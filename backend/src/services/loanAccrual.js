import { prisma } from "../db.js";
import { notify } from "./sms.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const roundMoney = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;
let accrualTimer = null;
let accrualRunActive = false;

export function calculateLoanCharges(loan, now = new Date()) {
  if (loan.status !== "APPROVED" || !loan.approvedAt || !loan.dueAt || loan.repaidAt) {
    return {
      accruedInterest: loan.accruedInterest || 0,
      accruedLateFine: loan.accruedLateFine || 0,
    };
  }

  const approvedAt = new Date(loan.approvedAt).getTime();
  const interestInterval = Math.max(1, loan.interestIntervalDays || 30) * DAY_MS;
  const interestPeriods = Math.max(0, Math.floor((now.getTime() - approvedAt) / interestInterval));
  const accruedInterest = roundMoney(loan.amount * (loan.interestRate / 100) * interestPeriods);

  const lateFineStart = new Date(loan.dueAt).getTime() + (loan.graceDays || 0) * DAY_MS;
  const lateFineInterval = Math.max(1, loan.lateFineIntervalDays || 1) * DAY_MS;
  const lateFinePeriods = Math.max(0, Math.floor((now.getTime() - lateFineStart) / lateFineInterval));
  const accruedLateFine = roundMoney((loan.lateFineAmount || 0) * lateFinePeriods);

  return { accruedInterest, accruedLateFine };
}

export function loanOutstanding(loan, payments = []) {
  const paid = payments
    .filter((payment) => payment.status === "PAID")
    .reduce((total, payment) => total + payment.amount, 0);
  return Math.max(0, loan.amount + (loan.accruedInterest || 0) + (loan.accruedLateFine || 0) - paid);
}

export async function refreshLoanAccruals(groupId) {
  const loans = await prisma.loan.findMany({
    where: { status: "APPROVED", repaidAt: null, ...(groupId ? { groupId } : {}) },
    include: {
      membership: { include: { user: true } },
      guarantorMembership: { include: { user: true } },
      group: { include: { leader: true } },
      payments: { where: { status: "PAID" }, select: { amount: true, status: true } },
    },
  });
  const now = new Date();

  for (const loan of loans) {
    const charges = calculateLoanCharges(loan, now);
    const outstanding = loanOutstanding({ ...loan, ...charges }, loan.payments);
    const repaidAt = outstanding <= 0 ? now : null;
    const liabilityAt = outstanding > 0 && loan.guarantorConsentStatus === "ACCEPTED"
      ? new Date(new Date(loan.dueAt).getTime() + (loan.graceDays || 0) * DAY_MS)
      : null;
    const guarantorLiableAt = liabilityAt && now >= liabilityAt ? liabilityAt : loan.guarantorLiableAt;
    const data = {
      ...charges,
      ...(repaidAt ? { repaidAt } : {}),
      ...(guarantorLiableAt ? { guarantorLiableAt } : {}),
    };
    let newlyLiable = false;
    if (!loan.guarantorLiableAt && guarantorLiableAt) {
      const result = await prisma.loan.updateMany({
        where: { id: loan.id, guarantorLiableAt: null, repaidAt: null },
        data,
      });
      newlyLiable = result.count === 1 && !repaidAt;
      if (result.count === 0) {
        await prisma.loan.update({ where: { id: loan.id }, data: charges });
      }
    } else {
      await prisma.loan.update({ where: { id: loan.id }, data });
    }

    if (newlyLiable) {
      if (loan.membership.user.contact) {
        notify(loan.membership.user.contact, `PAMOJA: Loan #${loan.id} is overdue. Your guarantor has been notified and may repay the outstanding balance.`);
      }
      if (loan.guarantorMembership?.user?.contact) {
        notify(loan.guarantorMembership.user.contact, `PAMOJA: You are now liable as guarantor for overdue loan #${loan.id} from "${loan.group.name}". You can repay it from the Loans page.`);
      }
      if (loan.group.leader.contact) {
        notify(loan.group.leader.contact, `PAMOJA: Loan #${loan.id} from "${loan.group.name}" is overdue; the guarantor has been notified.`);
      }
    }
  }
}

export function startLoanAccrualJob() {
  if (accrualTimer) return;
  const run = async () => {
    if (accrualRunActive) return;
    accrualRunActive = true;
    try {
      await refreshLoanAccruals();
    } catch (error) {
      console.error("[loans] accrual job failed:", error.message);
    } finally {
      accrualRunActive = false;
    }
  };
  run();
  accrualTimer = setInterval(run, 60 * 60 * 1000);
  accrualTimer.unref?.();
}