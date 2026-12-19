import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asId, asNumber, asEnum, normalizePhone } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import { evaluate } from "../services/anomaly.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();
router.use(authRequired);

const CONTRIBUTION_CATEGORIES = {
  CHAMA: "CHAMA",
  SAVINGS: "SAVINGS",
  MERRY_GO_ROUND: "MGR",
};
const CASH_CONTRIBUTION_CATEGORIES = ["CHAMA", "SAVINGS", "MERRY_GO_ROUND"];

// Start of the current contribution cycle, used for "paid this cycle".
function cycleStart(cycle) {
  const now = new Date();
  if (cycle === "WEEKLY") return new Date(now.getTime() - 7 * 86400000);
  if (cycle === "BIWEEKLY") return new Date(now.getTime() - 14 * 86400000);
  return new Date(now.getFullYear(), now.getMonth(), 1); // MONTHLY
}

// GET /api/contributions?groupId=  -> { contributions, total }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const rows = await prisma.contribution.findMany({
      where: { groupId },
      include: { membership: { include: { user: true } } },
      orderBy: { createdAt: "desc" },
    });
    const total = rows.filter((c) => c.status === "PAID").reduce((s, c) => s + c.amount, 0);

    res.json({
      contributions: rows.map((c) => ({
        id: c.id,
        memberName: c.membership?.user?.name || "Member",
        amount: c.amount,
        method: c.method,
        category: c.category,
        createdAt: c.createdAt,
        status: c.status,
        flagged: c.flagged,
      })),
      total,
    });
  })
);

// GET /api/contributions/mine?groupId=  -> { contributions, total, paidThisCycle }
router.get(
  "/mine",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    const membership = await requireMembership(req.auth.id, groupId);
    const category = req.query.category ? String(req.query.category).trim().toUpperCase() : null;
    if (category && !Object.hasOwn(CONTRIBUTION_CATEGORIES, category)) {
      throw badRequest("Choose a valid contribution area.");
    }

    const rows = await prisma.contribution.findMany({
      where: { groupId, membershipId: membership.id, ...(category ? { category } : {}) },
      orderBy: { createdAt: "desc" },
    });
    const total = rows.filter((c) => c.status === "PAID").reduce((s, c) => s + c.amount, 0);
    const start = cycleStart(group.cycle);
    const paidThisCycle = rows.some((c) => c.status === "PAID" && new Date(c.createdAt) >= start);

    res.json({
      contributions: rows.map((c) => ({
        id: c.id,
        amount: c.amount,
        method: c.method,
        category: c.category,
        createdAt: c.createdAt,
        status: c.status,
      })),
      total,
      paidThisCycle,
    });
  })
);

// POST /api/contributions/cash
// A group leader records cash already received from an active member.
router.post(
  "/cash",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    if (req.body.cashReceived !== true) {
      throw badRequest("Confirm that you have received the cash from the member.");
    }

    const membershipId = asId(req.body.membershipId, "membershipId");
    const membership = await prisma.membership.findFirst({
      where: { id: membershipId, groupId, status: "ACTIVE" },
    });
    if (!membership) throw badRequest("Choose an active member of this group.");

    const amount = asNumber(req.body.amount, "Amount", { min: 1 });
    const category = asEnum(req.body.category ?? "CHAMA", "Contribution area", CASH_CONTRIBUTION_CATEGORIES);
    const savingsType = category === "SAVINGS"
      ? asEnum(req.body.savingsType ?? "GENERAL", "Savings type", ["GENERAL", "TARGET"])
      : "GENERAL";
    let targetSavingsId = null;
    if (savingsType === "TARGET") {
      targetSavingsId = asId(req.body.targetSavingsId, "targetSavingsId");
      const target = await prisma.targetSavings.findFirst({
        where: { id: targetSavingsId, groupId, membershipId, status: "ACTIVE" },
      });
      if (!target) throw badRequest("Choose an active target savings plan belonging to this member.");
      if (new Date(target.targetDate) <= new Date()) throw badRequest("This target savings date has passed.");
    }

    let merryGoRoundId = null;
    if (category === "MERRY_GO_ROUND") {
      const round = await prisma.merryGoRound.findFirst({
        where: {
          groupId,
          status: "OPEN",
          members: { some: { membershipId } },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (!round) throw badRequest("This member is not assigned to an open merry-go-round round.");
      merryGoRoundId = round.id;
    }

    const anomaly = await evaluate({ groupId, amount, expectedAmount: group.contributionAmount });
    const contribution = await prisma.contribution.create({
      data: {
        groupId,
        membershipId,
        amount,
        method: "CASH",
        category,
        merryGoRoundId,
        savingsType,
        targetSavingsId,
        status: "PAID",
        flagged: anomaly.flagged,
      },
    });

    res.status(201).json({
      contribution: {
        id: contribution.id,
        amount: contribution.amount,
        method: contribution.method,
        category: contribution.category,
        status: contribution.status,
        flagged: contribution.flagged,
        createdAt: contribution.createdAt,
      },
    });
  })
);

// POST /api/contributions  { groupId, amount, phone, category } -> { contribution, mpesa }
// Sends an M-Pesa STK push. In simulator mode (no Daraja creds) the payment is
// marked PAID immediately; with real creds it stays PENDING until the Daraja
// callback confirms it (see routes/mpesa.js).
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);
    const amount = asNumber(req.body.amount, "Amount", { min: 1 });
    const phone = normalizePhone(req.body.phone);
    const category = String(req.body.category || "CHAMA").trim().toUpperCase();
    if (!Object.hasOwn(CONTRIBUTION_CATEGORIES, category)) throw badRequest("Choose a valid contribution area.");
    const categoryInfo = CONTRIBUTION_CATEGORIES[category];
    const savingsType = String(req.body.savingsType || "GENERAL").trim().toUpperCase();
    let targetSavingsId = null;
    if (category === "SAVINGS" && savingsType === "TARGET") {
      targetSavingsId = asId(req.body.targetSavingsId, "targetSavingsId");
      const target = await prisma.targetSavings.findFirst({
        where: { id: targetSavingsId, groupId, membershipId: membership.id, status: "ACTIVE" },
      });
      if (!target) throw badRequest("Choose an active target savings plan you own.");
      if (new Date(target.targetDate) <= new Date()) throw badRequest("This target savings date has passed.");
    } else if (category === "SAVINGS" && savingsType !== "GENERAL") {
      throw badRequest("Choose general or target savings.");
    } else if (category !== "SAVINGS" && savingsType !== "GENERAL") {
      throw badRequest("Savings type is only valid for savings.");
    }

    let merryGoRoundId = null;
    if (category === "MERRY_GO_ROUND") {
      const round = await prisma.merryGoRound.findFirst({
        where: {
          groupId,
          status: "OPEN",
          members: { some: { membershipId: membership.id } },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (!round) throw badRequest("You are not assigned to an open merry-go-round round.");
      merryGoRoundId = round.id;
    }

    // Flag statistical outliers up front (independent of payment status).
    const anomaly = await evaluate({ groupId, amount, expectedAmount: group.contributionAmount });

    // Kick off the mobile-money prompt.
    const push = await stkPush({
      phone,
      amount,
      accountRef: `${group.token}-${categoryInfo}`,
      description: category === "SAVINGS" ? "Savings contribution"
        : category === "MERRY_GO_ROUND" ? "Merry-go-round"
          : "Chama contribution",
    });

    const contribution = await prisma.contribution.create({
      data: {
        groupId,
        membershipId: membership.id,
        amount,
        method: "MPESA",
        category,
        merryGoRoundId,
        savingsType: category === "SAVINGS" ? savingsType : "GENERAL",
        targetSavingsId,
        status: push.simulated ? "PAID" : "PENDING",
        flagged: anomaly.flagged,
        phone,
        mpesaCheckoutId: push.checkoutId,
      },
    });

    res.status(201).json({
      contribution: {
        id: contribution.id,
        amount: contribution.amount,
        method: contribution.method,
        category: contribution.category,
        status: contribution.status,
        flagged: contribution.flagged,
        createdAt: contribution.createdAt,
      },
      mpesa: { simulated: push.simulated, checkoutId: push.checkoutId },
    });
  })
);

export default router;
