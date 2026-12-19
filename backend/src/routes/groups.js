import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest, notFound } from "../lib/http.js";
import { asString, optionalString, asNumber, asEnum, asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireGroupLeader, requireActiveMembership, getGroupOr404 } from "../lib/guards.js";
import { groupBalance, contributedByMember } from "../lib/finance.js";

const router = Router();
router.use(authRequired);

const CYCLES = ["WEEKLY", "BIWEEKLY", "MONTHLY"];
const DEFAULT_LOAN_TERMS = "Loan requests require group leader approval, paid contributions, and repayment within the agreed term. Requests are limited to three times paid contributions and the group funds currently available. Each member may have one pending request.";

// Generate a short, unguessable, unambiguous join token (no 0/O/1/I/L).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomToken(len = 6) {
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}
async function uniqueToken() {
  for (let i = 0; i < 20; i++) {
    const t = randomToken();
    const clash = await prisma.group.findUnique({ where: { token: t } });
    if (!clash) return t;
  }
  // Extremely unlikely; widen to avoid an infinite loop.
  return randomToken(8);
}

// Shape a single group as the frontend's /groups/mine item.
async function serializeGroupForUser(group, membership) {
  const [memberCount, pendingCount] = await Promise.all([
    prisma.membership.count({ where: { groupId: group.id, status: "ACTIVE" } }),
    prisma.membership.count({ where: { groupId: group.id, status: "PENDING" } }),
  ]);
  return {
    id: group.id,
    name: group.name,
    purpose: group.purpose || "",
    token: group.token,
    contributionAmount: group.contributionAmount,
    cycle: group.cycle,
    fineDailyIncrease: group.fineDailyIncrease,
    fineGraceDays: group.fineGraceDays,
    fineRemindersEnabled: group.fineRemindersEnabled,
    loanTerms: group.loanTerms,
    memberCount,
    pendingCount,
    membershipStatus: membership.status, // ACTIVE | PENDING
    role: membership.role, // LEADER | MEMBER
  };
}

// GET /api/groups/mine -> { groups: [...] }
router.get(
  "/mine",
  asyncHandler(async (req, res) => {
    const memberships = await prisma.membership.findMany({
      where: { userId: req.auth.id, status: { in: ["ACTIVE", "PENDING"] } },
      include: { group: true },
      orderBy: { joinedAt: "asc" },
    });
    const groups = await Promise.all(memberships.map((m) => serializeGroupForUser(m.group, m)));
    res.json({ groups });
  })
);

// POST /api/groups  { name, purpose, contributionAmount, cycle } -> { group }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const name = asString(req.body.name, "Group name", { max: 80 });
    const purpose = optionalString(req.body.purpose, "Purpose", { max: 400 });
    const contributionAmount = asNumber(req.body.contributionAmount ?? 0, "Contribution amount", { min: 0 });
    const cycle = asEnum(req.body.cycle ?? "MONTHLY", "Cycle", CYCLES);
    const fineDailyIncrease = asNumber(req.body.fineDailyIncrease ?? 10, "Daily fine increase", { min: 5, max: 100000, integer: true });
    const fineGraceDays = asNumber(req.body.fineGraceDays ?? 3, "Fine grace period", { min: 0, max: 365, integer: true });
    const fineRemindersEnabled = req.body.fineRemindersEnabled ?? true;
    if (typeof fineRemindersEnabled !== "boolean") throw badRequest("Fine reminder setting must be true or false.");

    const token = await uniqueToken();
    const group = await prisma.group.create({
      data: {
        name,
        purpose,
        contributionAmount,
        cycle,
        fineDailyIncrease,
        fineGraceDays,
        fineRemindersEnabled,
        loanTerms: req.body.loanTerms === undefined
          ? DEFAULT_LOAN_TERMS
          : asString(req.body.loanTerms, "Loan terms", { max: 2000 }),
        token,
        leaderId: req.auth.id,
        memberships: {
          create: { userId: req.auth.id, role: "LEADER", status: "ACTIVE" },
        },
      },
      include: { memberships: { where: { userId: req.auth.id } } },
    });

    const membership = group.memberships[0];
    res.status(201).json({ group: await serializeGroupForUser(group, membership) });
  })
);

// PUT /api/groups/:id/loan-terms — update the group's borrower terms.
router.put(
  "/:id/loan-terms",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.params.id, "group id");
    const currentGroup = await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);
    const data = {
      loanTerms: req.body.loanTerms === undefined
        ? currentGroup.loanTerms
        : asString(req.body.loanTerms, "Loan terms", { max: 2000 }),
      loanInterestRate: asNumber(req.body.loanInterestRate ?? currentGroup.loanInterestRate, "Interest rate", { min: 0, max: 100 }),
      loanInterestIntervalDays: asNumber(req.body.loanInterestIntervalDays ?? currentGroup.loanInterestIntervalDays, "Interest interval", { min: 1, max: 365, integer: true }),
      loanLateFineAmount: asNumber(req.body.loanLateFineAmount ?? currentGroup.loanLateFineAmount, "Late fine", { min: 0, max: 100000 }),
      loanLateFineIntervalDays: asNumber(req.body.loanLateFineIntervalDays ?? currentGroup.loanLateFineIntervalDays, "Late fine interval", { min: 1, max: 365, integer: true }),
      loanGraceDays: asNumber(req.body.loanGraceDays ?? currentGroup.loanGraceDays, "Loan grace period", { min: 0, max: 365, integer: true }),
    };
    const group = await prisma.group.update({ where: { id: groupId }, data });
    res.json({
      loanTerms: group.loanTerms,
      loanPolicy: {
        interestRate: group.loanInterestRate,
        interestIntervalDays: group.loanInterestIntervalDays,
        lateFineAmount: group.loanLateFineAmount,
        lateFineIntervalDays: group.loanLateFineIntervalDays,
        graceDays: group.loanGraceDays,
      },
    });
  })
);

// GET /api/groups/by-token/:token -> { group } (leader management view)
router.get(
  "/by-token/:token",
  asyncHandler(async (req, res) => {
    const token = String(req.params.token || "").trim().toUpperCase();
    const group = await prisma.group.findUnique({ where: { token } });
    if (!group) throw notFound("No group found for that token.");

    // Only the group's leader may manage it by token.
    await requireGroupLeader(req.auth.id, group.id);

    const memberships = await prisma.membership.findMany({
      where: { groupId: group.id, status: { in: ["ACTIVE", "PENDING"] } },
      include: { user: true },
      orderBy: { joinedAt: "asc" },
    });
    const contributed = await contributedByMember(group.id);
    const [memberCount, balance] = await Promise.all([
      prisma.membership.count({ where: { groupId: group.id, status: "ACTIVE" } }),
      groupBalance(group.id),
    ]);

    const members = memberships.map((m) => ({
      id: m.id, // membershipId — the approve/reject endpoints key off this
      name: m.user.name,
      contact: m.user.contact || "",
      status: m.status === "ACTIVE" ? "APPROVED" : "PENDING",
      joinedAt: m.joinedAt,
      contributed: contributed.get(m.id) || 0,
    }));

    res.json({
      group: {
        id: group.id,
        name: group.name,
        purpose: group.purpose || "",
        token: group.token,
        contributionAmount: group.contributionAmount,
        cycle: group.cycle,
        fineDailyIncrease: group.fineDailyIncrease,
        fineGraceDays: group.fineGraceDays,
        fineRemindersEnabled: group.fineRemindersEnabled,
        loanTerms: group.loanTerms,
        memberCount,
        balance,
        members,
      },
    });
  })
);

// GET /api/groups/:id/members -> { members } (fellow ACTIVE members)
router.get(
  "/:id/members",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.params.id, "group id");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const memberships = await prisma.membership.findMany({
      where: { groupId, status: "ACTIVE" },
      include: { user: true },
      orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
    });
    const contributed = await contributedByMember(groupId);

    const members = memberships.map((m) => ({
      id: m.id,
      name: m.user.name,
      contact: m.user.contact || "",
      status: "ACTIVE",
      role: m.role,
      isMe: m.userId === req.auth.id,
      contributed: contributed.get(m.id) || 0,
    }));
    res.json({ members });
  })
);

// POST /api/groups/:id/token/regenerate -> { token }
router.post(
  "/:id/token/regenerate",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.params.id, "group id");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const token = await uniqueToken();
    await prisma.group.update({ where: { id: groupId }, data: { token } });
    res.json({ token });
  })
);

export default router;
