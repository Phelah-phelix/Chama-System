import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, notFound, badRequest, forbidden } from "../lib/http.js";
import { asId, asNumber, normalizePhone, optionalString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import { detectLoanAnomaly, scoreLoan } from "../services/ml.js";
import { listAnomalies } from "../services/anomaly.js";
import { loanOutstanding, refreshLoanAccruals } from "../services/loanAccrual.js";
import { memberContributed, availablePoolBalance, groupBalance } from "../lib/finance.js";
import { notify } from "../services/sms.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();
router.use(authRequired);

function addMonths(date, months) {
  const result = new Date(date);
  const originalDay = result.getDate();
  result.setMonth(result.getMonth() + months);
  if (result.getDate() < originalDay) result.setDate(0);
  return result;
}

// GET /api/loans?groupId=  -> { loans, anomalies }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);
    await refreshLoanAccruals(groupId);

    const rows = await prisma.loan.findMany({
      where: { groupId },
      include: {
        membership: { include: { user: true } },
        guarantorMembership: { include: { user: { select: { name: true } } } },
      },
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
    const [availableFunds, currentGroupBalance, contributionCategories, paidFines, memberContributionTotal] = await Promise.all([
      availablePoolBalance(groupId),
      groupBalance(groupId),
      prisma.contribution.groupBy({
        by: ["category"],
        where: { groupId, status: "PAID" },
        _sum: { amount: true },
      }),
      prisma.fine.aggregate({
        _sum: { amount: true },
        where: { groupId, status: "PAID" },
      }),
      memberContributed(membership.id),
    ]);
    const amountForCategory = (category) => contributionCategories.find((item) => item.category === category)?._sum.amount || 0;
    const maximumLoanAmount = Math.min(availableFunds, memberContributionTotal * 3);

    res.json({
      loanTerms: group.loanTerms,
      loanPolicy: {
        interestRate: group.loanInterestRate,
        interestIntervalDays: group.loanInterestIntervalDays,
        lateFineAmount: group.loanLateFineAmount,
        lateFineIntervalDays: group.loanLateFineIntervalDays,
        graceDays: group.loanGraceDays,
      },
      groupBalance: currentGroupBalance,
      availablePoolBalance: availableFunds,
      maximumLoanAmount,
      memberContributionTotal,
      groupFunds: {
        contributions: amountForCategory("CHAMA"),
        savings: amountForCategory("SAVINGS"),
        fines: paidFines._sum.amount || 0,
      },
      loans: rows.map((l) => {
        const payments = paymentsByLoan.get(l.id) || { paid: 0, pending: 0 };
        const outstanding = loanOutstanding(l, [{ status: "PAID", amount: payments.paid }]);
        return {
          id: l.id,
          membershipId: l.membershipId,
          guarantorMembershipId: l.guarantorMembershipId,
          guarantorName: l.guarantorMembership?.user?.name || null,
          guarantorConsentStatus: l.guarantorConsentStatus,
          guarantorLiableAt: l.guarantorLiableAt,
          isGuarantor: l.guarantorMembershipId === membership.id,
          interestRate: l.interestRate,
          interestIntervalDays: l.interestIntervalDays,
          lateFineAmount: l.lateFineAmount,
          lateFineIntervalDays: l.lateFineIntervalDays,
          graceDays: l.graceDays,
          accruedInterest: l.accruedInterest,
          accruedLateFine: l.accruedLateFine,
          memberName: l.membership?.user?.name || "Member",
          mine: l.membership?.userId === req.auth.id,
          amount: l.amount,
          paidAmount: payments.paid,
          accruedInterest: l.accruedInterest,
          accruedLateFine: l.accruedLateFine,
          dueAt: l.dueAt,
          approvedAt: l.approvedAt,
          interestRate: l.interestRate,
          interestIntervalDays: l.interestIntervalDays,
          lateFineAmount: l.lateFineAmount,
          lateFineIntervalDays: l.lateFineIntervalDays,
          graceDays: l.graceDays,
          outstanding,
          availableForPayment: Math.max(0, outstanding - payments.pending),
          paymentPending: payments.pending > 0,
          termMonths: l.termMonths,
          purpose: l.purpose || "",
          termsAcceptedAt: l.termsAcceptedAt,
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
    const group = await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);
    const amount = asNumber(req.body.amount, "Amount", { min: 1 });
    const termMonths = asNumber(req.body.termMonths ?? 6, "Term", { min: 1, max: 60, integer: true });
    const purpose = optionalString(req.body.purpose, "Purpose", { max: 200 });
    const guarantorMembershipId = asId(req.body.guarantorMembershipId, "guarantor membership id");
    const guarantorMembership = await prisma.membership.findFirst({
      where: { id: guarantorMembershipId, groupId, status: "ACTIVE" },
      include: { user: true },
    });
    if (!guarantorMembership) throw badRequest("Choose an active member of this group as your guarantor.");
    if (guarantorMembership.id === membership.id) throw badRequest("You cannot guarantee your own loan.");
    if (req.body.acceptTerms !== true) throw badRequest("You must accept this group's loan terms before applying.");
    if (req.body.acceptedTermsText !== group.loanTerms) {
      throw badRequest("The group loan terms have changed. Review and accept the current terms before applying.");
    }

    // Assemble the features the ML service (or heuristic) needs.
    const [user, contributed, poolBalance, pendingLoan] = await Promise.all([
      prisma.user.findUnique({ where: { id: req.auth.id } }),
      memberContributed(membership.id),
      availablePoolBalance(groupId),
      prisma.loan.findFirst({ where: { membershipId: membership.id, status: "PENDING" } }),
    ]);
    const eligibilityIssues = [];
    if (contributed <= 0) eligibilityIssues.push("Make a paid contribution before applying.");
    if (amount > contributed * 3) eligibilityIssues.push("The request cannot exceed three times your paid contributions.");
    if (pendingLoan) eligibilityIssues.push("You already have a loan request awaiting a decision.");
    if (pendingLoan) throw badRequest(eligibilityIssues.join(" "));
    if (amount > poolBalance) eligibilityIssues.push(`The request exceeds the group's available pool balance of KES ${poolBalance}.`);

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
    if (automaticallyRejected) {
      eligibilityIssues.push(`Automatically rejected because predicted default risk is high (${Math.round(score * 100)}%).`);
    }
    const anomalyFlag = Boolean(anomaly?.alert);
    const anomalyReason = anomalyFlag
      ? [anomaly.reason, ...(anomaly.details || [])].filter(Boolean).join("; ")
      : null;

    const loan = await prisma.$transaction(async (tx) => {
      const currentAvailable = await availablePoolBalance(groupId, tx);
      const decisionReasons = [...eligibilityIssues];
      if (amount > currentAvailable && !decisionReasons.some((reason) => reason.includes("available pool balance"))) {
        decisionReasons.push(`The request exceeds the group's available pool balance of KES ${currentAvailable}.`);
      }
      return tx.loan.create({
        data: {
          groupId,
          membershipId: membership.id,
          guarantorMembershipId,
          guarantorConsentStatus: "PENDING",
          amount,
          termMonths,
          purpose,
          interestRate: group.loanInterestRate,
          interestIntervalDays: group.loanInterestIntervalDays,
          lateFineAmount: group.loanLateFineAmount,
          lateFineIntervalDays: group.loanLateFineIntervalDays,
          graceDays: group.loanGraceDays,
          termsAcceptedAt: new Date(),
          termsAcceptedText: req.body.acceptedTermsText,
          riskScore: score,
          riskBand: band,
          status: decisionReasons.length ? "REJECTED" : "PENDING",
          decisionReason: decisionReasons.length ? decisionReasons.join(" ") : null,
          anomalyFlag,
          anomalyScore: anomaly?.score || 0,
          anomalySeverity: anomaly?.severity || "NONE",
          anomalyReason,
        },
      });
    }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 15000 });

    if (loan.status === "REJECTED" && user?.contact) {
      notify(user.contact, `PAMOJA: Your loan request of KES ${amount} was automatically declined. ${loan.decisionReason || "It did not meet the group loan criteria."}`);
    }
    if (loan.status === "PENDING" && guarantorMembership.user.contact) {
      notify(guarantorMembership.user.contact, `PAMOJA: ${user?.name || "A group member"} has requested you as guarantor for a KES ${amount} loan. Review and consent in your Pamoja account.`);
    }

    res.status(201).json({
      loan: {
        id: loan.id,
        amount: loan.amount,
        termMonths: loan.termMonths,
        purpose: loan.purpose || "",
        groupName: group.name,
        termsAccepted: true,
        guarantorName: guarantorMembership.user.name,
        guarantorConsentStatus: loan.guarantorConsentStatus,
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

router.post(
  "/:id/guarantor-consent",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    const loan = await prisma.loan.findUnique({
      where: { id },
      include: {
        membership: { include: { user: true } },
        guarantorMembership: { include: { user: true } },
        group: { include: { leader: true } },
      },
    });
    if (!loan) throw notFound("Loan not found.");
    const guarantorMembership = await requireActiveMembership(req.auth.id, loan.groupId);
    if (guarantorMembership.id !== loan.guarantorMembershipId) {
      throw forbidden("Only the selected guarantor can respond to this request.");
    }
    if (loan.status !== "PENDING" || loan.guarantorConsentStatus !== "PENDING") {
      throw badRequest("This guarantor request is no longer awaiting consent.");
    }
    const action = String(req.body.action || "").toLowerCase();
    if (action !== "accept" && action !== "decline") {
      throw badRequest("Choose whether to accept or decline guarantor responsibility.");
    }
    const accepted = action === "accept";
    const updated = await prisma.loan.update({
      where: { id },
      data: {
        guarantorConsentStatus: accepted ? "ACCEPTED" : "DECLINED",
        guarantorConsentedAt: accepted ? new Date() : null,
        ...(!accepted ? { status: "REJECTED", decisionReason: "The selected guarantor declined responsibility." } : {}),
      },
    });
    const message = accepted
      ? `${loan.guarantorMembership.user.name} accepted guarantor responsibility for your loan request.`
      : `${loan.guarantorMembership.user.name} declined the guarantor request. Your loan application has been rejected.`;
    if (loan.membership.user.contact) notify(loan.membership.user.contact, `PAMOJA: ${message}`);
    if (loan.group.leader.contact) notify(loan.group.leader.contact, `PAMOJA: Guarantor ${accepted ? "consent received" : "declined"} for loan #${loan.id} in "${loan.group.name}".`);
    res.json({ ok: true, guarantorConsentStatus: updated.guarantorConsentStatus, status: updated.status });
  })
);

// POST /api/loans/:id/pay { amount, phone } -> { payment, outstanding }
router.post(
  "/:id/pay",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    let loan = await prisma.loan.findUnique({
      where: { id },
      include: {
        membership: { include: { user: true } },
        guarantorMembership: { include: { user: true } },
        group: true,
      },
    });
    if (!loan) throw notFound("Loan not found.");
    await refreshLoanAccruals(loan.groupId);
    loan = await prisma.loan.findUnique({
      where: { id },
      include: {
        membership: { include: { user: true } },
        guarantorMembership: { include: { user: true } },
        group: true,
      },
    });
    const membership = await requireActiveMembership(req.auth.id, loan.groupId);
    const isBorrower = membership.id === loan.membershipId;
    const isLiableGuarantor = membership.id === loan.guarantorMembershipId
      && loan.guarantorConsentStatus === "ACCEPTED"
      && Boolean(loan.guarantorLiableAt);
    if (!isBorrower && !isLiableGuarantor) {
      throw forbidden("Only the borrower or a guarantor whose liability has started can repay this loan.");
    }
    if (loan.status !== "APPROVED") throw badRequest("Only approved loans can be repaid.");

    const amount = asNumber(req.body.amount, "Payment amount", { min: 1, integer: true });
    const defaultPhone = isBorrower ? loan.membership.user.contact : loan.guarantorMembership.user.contact;
    const phone = normalizePhone(req.body.phone || defaultPhone, "M-Pesa phone number");

    const reservation = await prisma.$transaction(async (tx) => {
      const existingPending = await tx.loanPayment.findFirst({
        where: { loanId: id, status: "PENDING" },
        select: { id: true },
      });
      if (existingPending) throw badRequest("A loan payment prompt is already pending.");

      const currentLoan = await tx.loan.findUnique({ where: { id } });
      const { _sum } = await tx.loanPayment.aggregate({
        where: { loanId: id, status: "PAID" },
        _sum: { amount: true },
      });
      const outstanding = loanOutstanding(currentLoan, [{ status: "PAID", amount: _sum.amount || 0 }]);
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
    if (push.simulated) await refreshLoanAccruals(loan.groupId);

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

// POST /api/loans/:id/pay/cash — leader records cash already received.
router.post(
  "/:id/pay/cash",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "loan id");
    const loan = await prisma.loan.findUnique({ where: { id } });
    if (!loan) throw notFound("Loan not found.");
    await requireGroupLeader(req.auth.id, loan.groupId);
    if (req.body.cashReceived !== true) {
      throw badRequest("Confirm that you have received the cash from the member.");
    }

    const amount = asNumber(req.body.amount, "Payment amount", { min: 1, integer: true });
    await refreshLoanAccruals(loan.groupId);
    const payment = await prisma.$transaction(async (tx) => {
      const currentLoan = await tx.loan.findUnique({ where: { id } });
      if (!currentLoan || currentLoan.status !== "APPROVED") {
        throw badRequest("Cash repayments can only be recorded for an approved loan.");
      }

      const pendingPayment = await tx.loanPayment.findFirst({
        where: { loanId: id, status: "PENDING" },
        select: { id: true },
      });
      if (pendingPayment) {
        throw badRequest("A M-Pesa repayment is pending for this loan. Wait for its result before recording cash.");
      }

      const { _sum } = await tx.loanPayment.aggregate({
        where: { loanId: id, status: "PAID" },
        _sum: { amount: true },
      });
      const outstanding = loanOutstanding(currentLoan, [{ status: "PAID", amount: _sum.amount || 0 }]);
      if (outstanding <= 0) throw badRequest("This loan has already been fully repaid.");
      if (amount > outstanding) {
        throw badRequest(`Cash repayment cannot exceed the outstanding balance of KES ${outstanding}.`);
      }

      return tx.loanPayment.create({
        data: { loanId: id, amount, method: "CASH", status: "PAID" },
      });
    }, { isolationLevel: "Serializable" });
    await refreshLoanAccruals(loan.groupId);

    res.status(201).json({
      payment: {
        id: payment.id,
        amount: payment.amount,
        method: payment.method,
        status: payment.status,
        createdAt: payment.createdAt,
      },
    });
  })
);

// Load a loan and ensure the caller leads its group.
async function loadForLeader(loanId, userId) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    include: {
      membership: { include: { user: true } },
      guarantorMembership: { include: { user: true } },
      group: true,
    },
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
    if (!loan.termsAcceptedAt || loan.termsAcceptedText !== loan.group.loanTerms) {
      throw badRequest("The member must review the current group terms and submit a new loan request before approval.");
    }
    if (!loan.guarantorMembershipId || loan.guarantorConsentStatus !== "ACCEPTED") {
      throw badRequest("The selected guarantor must consent before the group leader can approve this loan.");
    }

    const approvedAt = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const available = await availablePoolBalance(loan.groupId, tx, { excludePendingLoanId: id });
      if (loan.amount > available) {
        throw badRequest(`Cannot approve this loan: only KES ${available} remains available in the group pool.`);
      }
      return tx.loan.update({
        where: { id },
        data: { status: "APPROVED", approvedAt, dueAt: addMonths(approvedAt, loan.termMonths) },
      });
    }, { isolationLevel: "Serializable" });
    if (loan.membership.user.contact) {
      notify(loan.membership.user.contact, `PAMOJA: Your loan of KES ${loan.amount} from "${loan.group.name}" has been APPROVED.`);
    }
    if (loan.guarantorMembership.user.contact) {
      notify(loan.guarantorMembership.user.contact, `PAMOJA: You are the guarantor for loan #${loan.id} from "${loan.group.name}". Repayment is due ${new Date(updated.dueAt).toLocaleDateString("en-KE")}.`);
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
