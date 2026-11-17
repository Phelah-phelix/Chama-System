import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";
import { asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import {
  sumPaidContributions,
  sumApprovedLoans,
  sumPaidFines,
  groupBalance,
  contributedByMember,
  monthlyContributionSeries,
} from "../lib/finance.js";

const router = Router();
router.use(authRequired);

// GET /api/reports/summary?groupId= -> { totals, monthly, rotation, rotationNext, perMember }
// Leader-only financial statement for the whole group and each member.
router.get(
  "/summary",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const [
      contributions,
      loansDisbursed,
      activeLoansCount,
      finesCollected,
      balance,
      members,
      monthly,
      contributedMap,
      loanRows,
      fineRows,
    ] = await Promise.all([
      sumPaidContributions(groupId),
      sumApprovedLoans(groupId),
      prisma.loan.count({ where: { groupId, status: "APPROVED" } }),
      sumPaidFines(groupId),
      groupBalance(groupId),
      prisma.membership.findMany({
        where: { groupId, status: "ACTIVE" },
        include: { user: true },
        orderBy: { joinedAt: "asc" },
      }),
      monthlyContributionSeries({ groupId, months: 6 }),
      contributedByMember(groupId),
      // Approved loans per member (what they've borrowed / still owe).
      prisma.loan.groupBy({
        by: ["membershipId"],
        where: { groupId, status: "APPROVED" },
        _sum: { amount: true },
      }),
      // Fines incurred per member (exclude waived ones).
      prisma.fine.groupBy({
        by: ["membershipId"],
        where: { groupId, status: { not: "WAIVED" } },
        _sum: { amount: true },
      }),
    ]);

    const loanMap = new Map(loanRows.map((r) => [r.membershipId, r._sum.amount || 0]));
    const fineMap = new Map(fineRows.map((r) => [r.membershipId, r._sum.amount || 0]));

    const perMember = members.map((m) => {
      const borrowed = loanMap.get(m.id) || 0;
      return {
        membershipId: m.id,
        name: m.user.name,
        contributed: contributedMap.get(m.id) || 0,
        loans: borrowed, // total approved (borrowed)
        outstanding: borrowed, // no repayment tracking yet -> all still owed
        fines: fineMap.get(m.id) || 0,
      };
    });

    // Merry-go-round order: members in the order they joined. Without a payout
    // ledger nobody is marked paid yet, so the first in line is simply "Next".
    const rotation = members.map((m) => ({
      membershipId: m.id,
      memberName: m.user.name,
      paidOut: false,
    }));

    res.json({
      totals: {
        contributions, // KES
        members: members.length, // count
        loans: loansDisbursed, // KES (approved loans)
        activeLoans: activeLoansCount, // count of approved loans
        fines: finesCollected, // KES (paid fines)
        balance, // KES (net pot)
      },
      monthly, // [{ label, amount }]
      rotation, // [{ membershipId, memberName, paidOut }]
      rotationNext: rotation.length ? 0 : -1, // index of the next member to be paid
      perMember, // [{ membershipId, name, contributed, loans, outstanding, fines }]
    });
  })
);

export default router;
