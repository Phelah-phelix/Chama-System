import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, notFound, badRequest, forbidden } from "../lib/http.js";
import { asId, asNumber, normalizePhone, optionalString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import { detectLoanAnomaly, scoreLoan } from "../services/ml.js";
import { listAnomalies } from "../services/anomaly.js";
import { memberContributed, groupBalance } from "../lib/finance.js";
import { notify } from "../services/sms.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();
router.use(authRequired);

// GET /api/loans?groupId=  -> { loans, anomalies }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const rows = await prisma.loan.findMany({
      where: { groupId },
      include: { membership: { include: { user: true } } },
      orderBy: { createdAt: "desc" },
    });
    const paymentTotals = rows.length
      ? await prisma.loanPayment.groupBy({
        by: ["loanId", "status"],
        where: { loanId: { in: rows.map((loan) => loan.id) }, status: { in: ["PAID", "PENDING"] } },
        _sum: { amount: true },
      })
      : [];
    const paymentsByLoan = new Map();
    for (const payment of paymentTotals) {
      const amounts = paymentsByLoan.get(payment.loanId) || { paid: 0, pending: 0 };
      if (payment.status === "PAID") amounts.paid = payment._sum.amount || 0;
      if (payment.status === "PENDING") amounts.pending = payment._sum.amount || 0;
      paymentsByLoan.set(payment.loanId, amounts);
    }
    const anomalies = await listAnomalies(groupId);

    res.json({
      loans: rows.map((l) => {
        const payments = paymentsByLoan.get(l.id) || { paid: 0, pending: 0 };
        return {
          id: l.id,
          memberName: l.membership?.user?.name || "Member",
          mine: l.membership?.userId === req.auth.id,
          amount: l.amount,
          paidAmount: payments.paid,
          outstanding: Math.max(0, l.amount - payments.paid),
          availableForPayment: Math.max(0, l.amount - payments.paid - payments.pending),
          paymentPending: payments.pending > 0,
          termMonths: l.termMonths,
          purpose: l.purpose || "",
          riskScore: l.riskScore,
          riskBand: l.riskBand,
          decisionReason: l.decisionReason,
          anomalyFlag: l.anomalyFlag,
          anomalyScore: l.anomalyScore,
          anomalySeverity: l.anomalySeverity,
          anomalyReason: l.anomalyReason,
          status: l.status,
          createdAt: l.createdAt,
        };
      }),
      anomalies,
    });
  })
);

// POST /api/loans  { groupId, amount, termMonths, purpose } -> { loan }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);
    const amount = asNumber(req.body.amount, "Amount", { min: 1 });
    const termMonths = asNumber(req.body.termMonths ?? 6, "Term", { min: 1, max: 60, integer: true });
    const purpose = optionalString(req.body.purpose, "Purpose", { max: 200 });

    // Assemble the features the ML service (or heuristic) needs.
    const [user, contributed, poolBalance, pendingLoan] = await Promise.all([
      prisma.user.findUnique({ where: { id: req.auth.id } }),
      memberContributed(membership.id),
      groupBalance(groupId),
      prisma.loan.findFirst({ where: { membershipId: membership.id, status: "PENDING" } }),
    ]);
    const eligibilityIssues = [];
    if (contributed <= 0) eligibilityIssues.push("Make a paid contribution before applying.");
    if (amount > contributed * 3) eligibilityIssues.push("The request cannot exceed three times your paid contributions.");
    if (amount > Math.max(0, poolBalance)) eligibilityIssues.push("The request exceeds the group's available pool balance.");
    if (pendingLoan) eligibilityIssues.push("You already have a loan request awaiting a decision.");
    if (eligibilityIssues.length) throw badRequest(eligibilityIssues.join(" "));

    const features = {
      amount,
      termMonths,
      monthlyIncome: user?.monthlyIncome || 0,
      contributed,
      poolBalance,
    };
    const [{ score, band, model }, anomaly] = await Promise.all([
      scoreLoan(features),
      detectLoanAnomaly(features),
    ]);
    const automaticallyRejected = score >= 0.67;
    const decisionReason = automaticallyRejected
      ? `Automatically rejected because predicted default risk is high (${Math.round(score * 100)}%).`
      : null;
    const anomalyFlag = Boolean(anomaly?.alert);
    const anomalyReason = anomalyFlag
      ? [anomaly.reason, ...(anomaly.details || [])].filter(Boolean).join("; ")
      : null;

    const loan = await prisma.loan.create({
      data: {
        groupId,
        membershipId: membership.id,
        amount,
        termMonths,
        purpose,
        riskScore: score,
        riskBand: band,
        status: automaticallyRejected ? "REJECTED" : "PENDING",
        decisionReason,
        anomalyFlag,
        anomalyScore: anomaly?.score || 0,
        anomalySeverity: anomaly?.severity || "NONE",
        anomalyReason,
      },
    });

    if (automaticallyRejected && user?.contact) {
      notify(user.contact, `PAMOJA: Your loan request of KES ${amount} was automatically declined because its predicted default risk is high.`);
    }

    res.status(201).json({
      loan: {
        id: loan.id,
        amount: loan.amount,
        termMonths: loan.termMonths,
        purpose: loan.purpose || "",
        riskScore: loan.riskScore,
        riskBand: loan.riskBand,
        status: loan.status,
        decisionReason: loan.decisionReason,
        anomalyFlag: loan.anomalyFlag,
        anomalyScore: loan.anomalyScore,
        anomalySeverity: loan.anomalySeverity,
        anomalyReason: loan.anomalyReason,
        model,
      },
    });
  })
);

// POST /api/loans/:id/pay { amount, phone } -> { payment, outstanding }
router.post(
  "/:id/pay",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    const loan = await prisma.loan.findUnique({
      where: { id },
      include: { membership: { include: { user: true } }, group: true },
    });
    if (!loan) throw notFound("Loan not found.");
    const membership = await requireActiveMembership(req.auth.id, loan.groupId);
    if (membership.id !== loan.membershipId) throw forbidden("Only the borrowing member can repay this loan.");
    if (loan.status !== "APPROVED") throw badRequest("Only approved loans can be repaid.");

    const amount = asNumber(req.body.amount, "Payment amount", { min: 1, integer: true });
    const phone = normalizePhone(req.body.phone || loan.membership.user.contact, "M-Pesa phone number");

    const reservation = await prisma.$transaction(async (tx) => {
      const existingPending = await tx.loanPayment.findFirst({
        where: { loanId: id, status: "PENDING" },
        select: { id: true },
      });
      if (existingPending) throw badRequest("A loan payment prompt is already pending.");

      const { _sum } = await tx.loanPayment.aggregate({
        where: { loanId: id, status: "PAID" },
        _sum: { amount: true },
      });
      const outstanding = Math.max(0, loan.amount - (_sum.amount || 0));
      if (outstanding <= 0) throw badRequest("This loan has already been fully repaid.");
      if (amount > outstanding) throw badRequest(`Payment cannot exceed the outstanding balance of KES ${outstanding}.`);

      const payment = await tx.loanPayment.create({
        data: { loanId: id, amount, phone, status: "PENDING" },
      });
      return { payment, outstanding };
    }, { isolationLevel: "Serializable" });

    let push;
    try {
      push = await stkPush({
        phone,
        amount,
        accountRef: `LOAN${loan.id}`,
        description: "Loan repayment",
      });
    } catch (error) {
      await prisma.loanPayment.update({ where: { id: reservation.payment.id }, data: { status: "FAILED" } });
      throw error;
    }

    const updated = await prisma.loanPayment.update({
      where: { id: reservation.payment.id },
      data: {
        mpesaCheckoutId: push.checkoutId,
        ...(push.simulated ? { status: "PAID" } : {}),
      },
    });

    res.status(201).json({
      payment: {
        id: updated.id,
        amount: updated.amount,
        status: updated.status,
        simulated: push.simulated,
      },
      outstanding: Math.max(0, reservation.outstanding - (push.simulated ? amount : 0)),
    });
  })
);

// Load a loan and ensure the caller leads its group.
async function loadForLeader(loanId, userId) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    include: { membership: { include: { user: true } }, group: true },
  });
  if (!loan) throw notFound("Loan not found.");
  await requireGroupLeader(userId, loan.groupId);
  return loan;
}

// POST /api/loans/:id/approve -> { ok, loan }
router.post(
  "/:id/approve",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    const loan = await loadForLeader(id, req.auth.id);
    if (loan.status !== "PENDING") throw badRequest("This loan has already been decided.");

    const updated = await prisma.loan.update({ where: { id }, data: { status: "APPROVED" } });
    if (loan.membership.user.contact) {
      notify(loan.membership.user.contact, `PAMOJA: Your loan of KES ${loan.amount} from "${loan.group.name}" has been APPROVED.`);
    }
    res.json({ ok: true, loan: { id: updated.id, status: updated.status } });
  })
);

// POST /api/loans/:id/reject -> { ok }
router.post(
  "/:id/reject",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    const loan = await loadForLeader(id, req.auth.id);
    if (loan.status !== "PENDING") throw badRequest("This loan has already been decided.");

    await prisma.loan.update({ where: { id }, data: { status: "REJECTED" } });
    if (loan.membership.user.contact) {
      notify(loan.membership.user.contact, `PAMOJA: Your loan request from "${loan.group.name}" was not approved this time.`);
    }
    res.json({ ok: true });
  })
);

export default router;
