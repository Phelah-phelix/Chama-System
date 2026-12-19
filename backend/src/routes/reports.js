import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, getGroupOr404 } from "../lib/guards.js";
import { refreshFineAmount } from "../services/fines.js";
import {
  sumPaidContributions,
  sumPaidFines,
  groupBalance,
  contributedByMember,
  monthlyContributionSeries,
} from "../lib/finance.js";

const router = Router();
router.use(authRequired);

// GET /api/reports/summary?groupId= -> { totals, monthly, rotation, rotationNext, perMember }
// Group financial statement, available to every active member.
router.get(
  "/summary",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const [
      contributions,
      approvedLoans,
      finesCollected,
      balance,
      members,
      monthly,
      contributedMap,
      fineRows,
      contributionByCategory,
      contributionByMemberCategory,
      savingsByType,
      activeRound,
    ] = await Promise.all([
      sumPaidContributions(groupId),
      prisma.loan.findMany({
        where: { groupId, status: "APPROVED" },
        select: {
          amount: true,
          membershipId: true,
          payments: { where: { status: "PAID" }, select: { amount: true, method: true } },
        },
      }),
      sumPaidFines(groupId),
      groupBalance(groupId),
      prisma.membership.findMany({
        where: { groupId, status: "ACTIVE" },
        include: { user: true },
        orderBy: { joinedAt: "asc" },
      }),
      monthlyContributionSeries({ groupId, months: 6 }),
      contributedByMember(groupId),
      // Fines incurred per member (exclude waived ones).
      prisma.fine.groupBy({
        by: ["membershipId"],
        where: { groupId, status: { not: "WAIVED" } },
        _sum: { amount: true },
      }),
      prisma.contribution.groupBy({
        by: ["category"],
        where: { groupId, status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.contribution.groupBy({
        by: ["membershipId", "category"],
        where: { groupId, status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.contribution.groupBy({
        by: ["savingsType"],
        where: { groupId, category: "SAVINGS", status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.merryGoRound.findFirst({
        where: { groupId, status: "OPEN" },
        include: {
          members: {
            include: { membership: { include: { user: true } } },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const loanMap = new Map();
    const outstandingLoanMap = new Map();
    for (const loan of approvedLoans) {
      const borrowed = loanMap.get(loan.membershipId) || 0;
      const outstanding = outstandingLoanMap.get(loan.membershipId) || 0;
      const repaid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
      loanMap.set(loan.membershipId, borrowed + loan.amount);
      outstandingLoanMap.set(loan.membershipId, outstanding + Math.max(0, loan.amount - repaid));
    }
    const loansDisbursed = approvedLoans.reduce((sum, loan) => sum + loan.amount, 0);
    const loanOutstanding = [...outstandingLoanMap.values()].reduce((sum, amount) => sum + amount, 0);
    const activeLoansCount = approvedLoans.filter((loan) => {
      const repaid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
      return loan.amount - repaid > 0;
    }).length;
    const fineMap = new Map(fineRows.map((r) => [r.membershipId, r._sum.amount || 0]));
    const memberCategoryMap = new Map();
    for (const row of contributionByMemberCategory) {
      const categories = memberCategoryMap.get(row.membershipId) || new Map();
      categories.set(row.category, row._sum.amount || 0);
      memberCategoryMap.set(row.membershipId, categories);
    }

    const perMember = members.map((m) => {
      const borrowed = loanMap.get(m.id) || 0;
      const categories = memberCategoryMap.get(m.id) || new Map();
      return {
        membershipId: m.id,
        name: m.user.name,
        contributed: contributedMap.get(m.id) || 0,
        chamaContributions: categories.get("CHAMA") || 0,
        savings: categories.get("SAVINGS") || 0,
        merryGoRoundContributions: categories.get("MERRY_GO_ROUND") || 0,
        loans: borrowed,
        outstanding: outstandingLoanMap.get(m.id) || 0,
        fines: fineMap.get(m.id) || 0,
      };
    });

    const categoryTotals = new Map(
      contributionByCategory.map((row) => [row.category, row._sum.amount || 0])
    );
    const rotation = activeRound
      ? activeRound.members
        .sort((a, b) => a.position - b.position)
        .map((member) => ({
          membershipId: member.membershipId,
          memberName: member.membership.user.name,
          number: member.position,
          paidOut: false,
        }))
      : [];

    res.json({
      totals: {
        contributions, // KES
        chamaContributions: categoryTotals.get("CHAMA") || 0,
        savings: categoryTotals.get("SAVINGS") || 0,
        savingsGeneral: savingsByType.find((row) => row.savingsType === "GENERAL")?._sum.amount || 0,
        savingsTarget: savingsByType.find((row) => row.savingsType === "TARGET")?._sum.amount || 0,
        merryGoRoundContributions: categoryTotals.get("MERRY_GO_ROUND") || 0,
        members: members.length, // count
        loans: loansDisbursed, // KES (approved loans)
        loanOutstanding, // KES (approved loans less paid repayments)
        activeLoans: activeLoansCount, // count of approved loans
        fines: finesCollected, // KES (paid fines)
        balance, // KES (net pot)
      },
      monthly, // [{ label, amount }]
      rotation, // [{ membershipId, memberName, paidOut }]
      rotationNext: rotation.length ? 0 : -1, // index of the next member to be paid
      rotationRoundId: activeRound?.id || null,
      perMember, // [{ membershipId, name, contributed, loans, outstanding, fines }]
    });
  })
);

const REPORT_AREAS = new Set(["CHAMA", "SAVINGS", "MERRY_GO_ROUND", "LOANS", "FINES"]);

// GET /api/reports/ledger?groupId=&area=CHAMA|SAVINGS|MERRY_GO_ROUND|LOANS|FINES
router.get(
  "/ledger",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    const area = String(req.query.area || "").trim().toUpperCase();
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);
    if (!REPORT_AREAS.has(area)) throw badRequest("Choose a valid report area.");

    if (area === "LOANS") {
      const loans = await prisma.loan.findMany({
        where: { groupId },
        select: {
          id: true,
          amount: true,
          status: true,
          createdAt: true,
          purpose: true,
          termMonths: true,
          riskBand: true,
          membership: { select: { user: { select: { name: true } } } },
          payments: { where: { status: "PAID" }, select: { amount: true } },
        },
        orderBy: { createdAt: "desc" },
      });
      const records = loans.map((loan) => ({
        id: loan.id,
        memberName: loan.membership.user.name,
        amount: loan.amount,
        paidAmount: loan.payments.reduce((sum, payment) => sum + payment.amount, 0),
        paymentMethods: [...new Set(loan.payments.map((payment) => payment.method))],
        outstanding: loan.status === "APPROVED"
          ? Math.max(0, loan.amount - loan.payments.reduce((sum, payment) => sum + payment.amount, 0))
          : 0,
        status: loan.status,
        date: loan.createdAt,
        detail: [loan.purpose, `${loan.termMonths} month(s)`, `${loan.riskBand} risk`].filter(Boolean).join(" · "),
      }));
      const approved = records.filter((row) => row.status === "APPROVED");
      return res.json({
        area,
        total: approved.reduce((sum, row) => sum + row.amount, 0),
        repaid: approved.reduce((sum, row) => sum + row.paidAmount, 0),
        outstanding: approved.reduce((sum, row) => sum + row.outstanding, 0),
        records,
      });
    }

    if (area === "FINES") {
      const fines = await prisma.fine.findMany({
        where: { groupId },
        include: { membership: { include: { user: true } } },
        orderBy: { createdAt: "desc" },
      });
      const accrued = await Promise.all(fines.map((fine) => refreshFineAmount(fine)));
      const records = accrued.map((fine) => ({
        id: fine.id,
        memberName: fine.membership.user.name,
        amount: fine.amount,
        method: fine.method,
        status: fine.status,
        date: fine.createdAt,
        detail: fine.reason || "Fine",
      }));
      return res.json({
        area,
        total: records.filter((row) => row.status === "PAID").reduce((sum, row) => sum + row.amount, 0),
        records,
      });
    }

    const contributions = await prisma.contribution.findMany({
      where: { groupId, category: area },
      include: {
        membership: { include: { user: true } },
        merryGoRound: {
          include: {
            members: { select: { membershipId: true, position: true } },
          },
        },
        targetSavings: { select: { reason: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    const records = contributions.map((contribution) => ({
      id: contribution.id,
      memberName: contribution.membership.user.name,
      amount: contribution.amount,
      method: contribution.method,
      status: contribution.status,
      date: contribution.createdAt,
      detail: area === "MERRY_GO_ROUND"
        ? `Round ${contribution.merryGoRoundId || "—"} · Number ${contribution.merryGoRound?.members.find((member) => member.membershipId === contribution.membershipId)?.position || "—"}`
        : area === "SAVINGS"
          ? contribution.savingsType === "TARGET"
            ? `Target savings · ${contribution.targetSavings?.reason || "Target"}`
            : "General savings"
          : "",
      receipt: contribution.mpesaReceipt,
    }));
    const rounds = area === "MERRY_GO_ROUND"
      ? await prisma.merryGoRound.findMany({
        where: { groupId },
        include: {
          members: {
            include: { membership: { include: { user: { select: { name: true } } } } },
          },
        },
        orderBy: { createdAt: "desc" },
      })
      : [];

    res.json({
      area,
      total: records.filter((row) => row.status === "PAID").reduce((sum, row) => sum + row.amount, 0),
      records,
      rounds: rounds.map((round) => ({
        id: round.id,
        status: round.status,
        createdAt: round.createdAt,
        members: round.members
          .sort((a, b) => a.position - b.position)
          .map((member) => ({
            membershipId: member.membershipId,
            name: member.membership.user.name,
            number: member.position,
          })),
      })),
    });
  })
);

export default router;
