import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asId, asNumber, asString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";

const router = Router();
router.use(authRequired);

async function getSavingsSummary(groupId, membershipId) {
  const [generalRows, targetRows, generalWithdrawals, targetWithdrawals] = await Promise.all([
    prisma.contribution.findMany({
      where: { groupId, membershipId, category: "SAVINGS", savingsType: "GENERAL", status: "PAID" },
      select: { amount: true },
    }),
    prisma.targetSavings.findMany({
      where: { groupId, membershipId },
      include: {
        contributions: { where: { status: "PAID" }, select: { amount: true } },
        withdrawals: { select: { amount: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.savingsWithdrawal.findMany({
      where: { groupId, membershipId, targetSavingsId: null },
      select: { amount: true },
    }),
    prisma.savingsWithdrawal.findMany({
      where: { groupId, membershipId, targetSavingsId: { not: null } },
      select: { targetSavingsId: true, amount: true },
    }),
  ]);

  const generalSaved = generalRows.reduce((sum, row) => sum + row.amount, 0);
  const generalWithdrawn = generalWithdrawals.reduce((sum, row) => sum + row.amount, 0);
  const withdrawnByTarget = new Map();
  targetWithdrawals.forEach((row) => {
    withdrawnByTarget.set(row.targetSavingsId, (withdrawnByTarget.get(row.targetSavingsId) || 0) + row.amount);
  });

  return {
    generalBalance: Math.max(0, generalSaved - generalWithdrawn),
    targets: targetRows.map((target) => {
      const saved = target.contributions.reduce((sum, row) => sum + row.amount, 0);
      const withdrawn = withdrawnByTarget.get(target.id) || 0;
      return {
        id: target.id,
        reason: target.reason,
        targetAmount: target.targetAmount,
        targetDate: target.targetDate,
        status: target.status,
        saved: Math.max(0, saved),
        balance: Math.max(0, saved - withdrawn),
        withdrawn,
        progress: target.targetAmount > 0 ? Math.min(100, Math.round((saved / target.targetAmount) * 100)) : 0,
        canWithdraw: new Date(target.targetDate) <= new Date() && saved - withdrawn > 0,
      };
    }),
  };
}

router.get("/", asyncHandler(async (req, res) => {
  const groupId = asId(req.query.groupId, "groupId");
  await getGroupOr404(groupId);
  const membership = await requireActiveMembership(req.auth.id, groupId);
  res.json(await getSavingsSummary(groupId, membership.id));
}));

router.get("/targets", asyncHandler(async (req, res) => {
  const groupId = asId(req.query.groupId, "groupId");
  await getGroupOr404(groupId);
  await requireGroupLeader(req.auth.id, groupId);
  const targets = await prisma.targetSavings.findMany({
    where: { groupId, status: "ACTIVE", targetDate: { gt: new Date() } },
    include: { membership: { include: { user: { select: { name: true } } } } },
    orderBy: { targetDate: "asc" },
  });
  res.json({
    targets: targets.map((target) => ({
      id: target.id,
      membershipId: target.membershipId,
      memberName: target.membership.user.name,
      reason: target.reason,
      targetAmount: target.targetAmount,
      targetDate: target.targetDate,
    })),
  });
}));

router.post("/targets", asyncHandler(async (req, res) => {
  const groupId = asId(req.body.groupId, "groupId");
  await getGroupOr404(groupId);
  const membership = await requireActiveMembership(req.auth.id, groupId);
  const reason = asString(req.body.reason, "Target reason", { max: 200 });
  const targetAmount = asNumber(req.body.targetAmount, "Target amount", { min: 1 });
  const targetDate = new Date(String(req.body.targetDate || ""));
  if (Number.isNaN(targetDate.getTime()) || targetDate <= new Date()) {
    throw badRequest("Target date must be a valid future date.");
  }

  const target = await prisma.targetSavings.create({
    data: { groupId, membershipId: membership.id, reason, targetAmount, targetDate },
  });
  res.status(201).json({ target });
}));

router.post("/targets/member", asyncHandler(async (req, res) => {
  const groupId = asId(req.body.groupId, "groupId");
  await getGroupOr404(groupId);
  await requireGroupLeader(req.auth.id, groupId);
  const membershipId = asId(req.body.membershipId, "membershipId");
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, groupId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!membership) throw badRequest("Choose an active member of this group.");

  const reason = asString(req.body.reason, "Target reason", { max: 200 });
  const targetAmount = asNumber(req.body.targetAmount, "Target amount", { min: 1 });
  const targetDate = new Date(String(req.body.targetDate || ""));
  if (Number.isNaN(targetDate.getTime()) || targetDate <= new Date()) {
    throw badRequest("Target date must be a valid future date.");
  }
  const target = await prisma.targetSavings.create({
    data: { groupId, membershipId, reason, targetAmount, targetDate },
  });
  res.status(201).json({ target });
}));

router.post("/general/withdraw", asyncHandler(async (req, res) => {
  const groupId = asId(req.body.groupId, "groupId");
  await getGroupOr404(groupId);
  const membership = await requireActiveMembership(req.auth.id, groupId);
  const amount = asNumber(req.body.amount, "Withdrawal amount", { min: 1 });
  const summary = await getSavingsSummary(groupId, membership.id);
  if (amount > summary.generalBalance) throw badRequest("Withdrawal amount exceeds your general savings balance.");

  const withdrawal = await prisma.savingsWithdrawal.create({
    data: { groupId, membershipId: membership.id, amount },
  });
  res.status(201).json({ withdrawal, balance: summary.generalBalance - amount });
}));

router.post("/targets/:id/withdraw", asyncHandler(async (req, res) => {
  const groupId = asId(req.body.groupId, "groupId");
  await getGroupOr404(groupId);
  const membership = await requireActiveMembership(req.auth.id, groupId);
  const targetId = asId(req.params.id, "targetSavingsId");
  const target = await prisma.targetSavings.findFirst({
    where: { id: targetId, groupId, membershipId: membership.id },
  });
  if (!target) throw badRequest("Target savings plan not found.");
  if (new Date(target.targetDate) > new Date()) {
    throw badRequest(`This target savings cannot be withdrawn until ${target.targetDate.toISOString().slice(0, 10)}.`);
  }

  const summary = await getSavingsSummary(groupId, membership.id);
  const targetSummary = summary.targets.find((row) => row.id === targetId);
  if (!targetSummary || targetSummary.balance <= 0) throw badRequest("There is no target savings balance to withdraw.");

  const withdrawal = await prisma.savingsWithdrawal.create({
    data: {
      groupId,
      membershipId: membership.id,
      targetSavingsId: targetId,
      amount: targetSummary.balance,
      reason: target.reason,
    },
  });
  await prisma.targetSavings.update({
    where: { id: targetId },
    data: { status: "WITHDRAWN" },
  });
  res.status(201).json({ withdrawal, balance: 0 });
}));

export default router;
