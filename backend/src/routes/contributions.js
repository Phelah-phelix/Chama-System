import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";
import { asId, asNumber, normalizePhone } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireMembership, getGroupOr404 } from "../lib/guards.js";
import { evaluate } from "../services/anomaly.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();
router.use(authRequired);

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

    const rows = await prisma.contribution.findMany({
      where: { groupId, membershipId: membership.id },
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
        createdAt: c.createdAt,
        status: c.status,
      })),
      total,
      paidThisCycle,
    });
  })
);

// POST /api/contributions  { groupId, amount, phone } -> { contribution, mpesa }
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

    // Flag statistical outliers up front (independent of payment status).
    const anomaly = await evaluate({ groupId, amount, expectedAmount: group.contributionAmount });

    // Kick off the mobile-money prompt.
    const push = await stkPush({
      phone,
      amount,
      accountRef: group.token,
      description: "Chama contribution",
    });

    const contribution = await prisma.contribution.create({
      data: {
        groupId,
        membershipId: membership.id,
        amount,
        method: "MPESA",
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
        status: contribution.status,
        flagged: contribution.flagged,
        createdAt: contribution.createdAt,
      },
      mpesa: { simulated: push.simulated, checkoutId: push.checkoutId },
    });
  })
);

export default router;
