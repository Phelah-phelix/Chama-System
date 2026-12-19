import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";
import { asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireMembership, getGroupOr404 } from "../lib/guards.js";
import { groupBalance, memberContributed } from "../lib/finance.js";
import { listAnomalies } from "../services/anomaly.js";
import { loanOutstanding, refreshLoanAccruals } from "../services/loanAccrual.js";

const router = Router();
router.use(authRequired);

// GET /api/dashboard/leader -> { summary }
// Aggregates every group the caller leads into one glance-able summary.
// NOTE: `activeLoans` is the CURRENCY total still outstanding on approved loans while
// `pendingLoans`, `members`, `pendingMembers` and `anomalies` are COUNTS.
router.get(
  "/leader",
  asyncHandler(async (req, res) => {
    const groups = await prisma.group.findMany({ where: { leaderId: req.auth.id } });
    const groupIds = groups.map((g) => g.id);

    if (groupIds.length === 0) {
      return res.json({
        summary: {
          totalContributions: 0,
          groups: 0,
          members: 0,
          pendingMembers: 0,
          activeLoans: 0,
          pendingLoans: 0,
          anomalies: 0,
        },
      });
    }

    await Promise.all(groupIds.map((id) => refreshLoanAccruals(id)));
    const [contribAgg, members, pendingMembers, approvedLoans, pendingLoans, anomalyLists] =
      await Promise.all([
        prisma.contribution.aggregate({
          _sum: { amount: true },
          where: { groupId: { in: groupIds }, status: "PAID" },
        }),
        prisma.membership.count({ where: { groupId: { in: groupIds }, status: "ACTIVE" } }),
        prisma.membership.count({ where: { groupId: { in: groupIds }, status: "PENDING" } }),
        prisma.loan.findMany({
          where: { groupId: { in: groupIds }, status: "APPROVED" },
          select: {
            amount: true,
            accruedInterest: true,
            accruedLateFine: true,
            payments: { where: { status: "PAID" }, select: { amount: true, status: true } },
          },
        }),
        prisma.loan.count({ where: { groupId: { in: groupIds }, status: "PENDING" } }),
        Promise.all(groupIds.map((id) => listAnomalies(id))),
      ]);

    const anomalies = anomalyLists.reduce((sum, list) => sum + list.length, 0);
    const activeLoans = approvedLoans.reduce((sum, loan) => sum + loanOutstanding(loan, loan.payments), 0);

    res.json({
      summary: {
        totalContributions: contribAgg._sum.amount || 0, // KES
        groups: groups.length, // count
        members, // count of ACTIVE memberships
        pendingMembers, // count
        activeLoans, // KES (outstanding approved loans)
        pendingLoans, // count
        anomalies, // count
      },
    });
  })
);

// GET /api/dashboard/member?groupId= -> { summary }
router.get(
  "/member",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireMembership(req.auth.id, groupId);
    await refreshLoanAccruals(groupId);

    const [myContributions, myCount, groupPool, members, myApproved, latestLoan, nextEvent] =
      await Promise.all([
        memberContributed(membership.id),
        prisma.contribution.count({ where: { membershipId: membership.id, status: "PAID" } }),
        groupBalance(groupId),
        prisma.membership.count({ where: { groupId, status: "ACTIVE" } }),
        prisma.loan.findMany({
          where: { membershipId: membership.id, status: "APPROVED" },
          select: {
            id: true,
            amount: true,
            accruedInterest: true,
            accruedLateFine: true,
            payments: { where: { status: "PAID" }, select: { amount: true, status: true } },
          },
        }),
        prisma.loan.findFirst({
          where: { membershipId: membership.id },
          orderBy: { createdAt: "desc" },
        }),
        prisma.event.findFirst({
          where: { groupId, date: { gte: new Date() } },
          orderBy: { date: "asc" },
        }),
      ]);

    // A friendly one-word status for the "My active loan" card footer.
    let loanStatus = "none";
    if (latestLoan) {
      if (latestLoan.status === "APPROVED") {
        const approvedBalance = myApproved.find((loan) => loan.id === latestLoan.id);
        loanStatus = approvedBalance && loanOutstanding(approvedBalance, approvedBalance.payments) > 0 ? "active" : "repaid";
      } else {
        loanStatus = latestLoan.status.toLowerCase();
      }
    }

    res.json({
      summary: {
        myContributions, // KES
        myCount, // count of PAID contributions
        groupPool, // KES (net pot balance)
        members, // count of ACTIVE members
        myActiveLoan: myApproved.reduce((sum, loan) => sum + loanOutstanding(loan, loan.payments), 0), // KES
        loanStatus, // string
        nextEvent: nextEvent ? nextEvent.date : null, // date | null
        nextVenue: nextEvent?.venue || "", // string
      },
    });
  })
);

export default router;
