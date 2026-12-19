import { prisma } from "../db.js";

// ---------------------------------------------------------------------------
// Financial aggregation helpers. Kept in one place so "balance", "contributed"
// and the monthly series mean the same thing across dashboards and reports.
//
//   pool balance = PAID contributions + PAID fines - outstanding approved loans
// ---------------------------------------------------------------------------

export async function sumPaidContributions(groupId) {
  const r = await prisma.contribution.aggregate({
    _sum: { amount: true },
    where: { groupId, status: "PAID" },
  });
  return r._sum.amount || 0;
}

export async function sumApprovedLoans(groupId) {
  const loans = await prisma.loan.findMany({
    where: { groupId, status: "APPROVED" },
    select: {
      amount: true,
      payments: {
        where: { status: "PAID" },
        select: { amount: true },
      },
    },
  });
  return loans.reduce((total, loan) => {
    const paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
    return total + Math.max(0, loan.amount - paid);
  }, 0);
}

export async function sumPaidFines(groupId) {
  const r = await prisma.fine.aggregate({
    _sum: { amount: true },
    where: { groupId, status: "PAID" },
  });
  return r._sum.amount || 0;
}

export async function groupBalance(groupId) {
  const [contrib, fines, loans] = await Promise.all([
    sumPaidContributions(groupId),
    sumPaidFines(groupId),
    sumApprovedLoans(groupId),
  ]);
  return contrib + fines - loans;
}

// Loan requests in review reserve funds so concurrent applications cannot
// collectively exceed the group's uncommitted pool.
export async function availablePoolBalance(groupId, db = prisma, { excludePendingLoanId } = {}) {
  const operations = [
    () => db.contribution.aggregate({
      _sum: { amount: true },
      where: { groupId, status: "PAID" },
    }),
    () => db.fine.aggregate({
      _sum: { amount: true },
      where: { groupId, status: "PAID" },
    }),
    () => db.loan.findMany({
      where: { groupId, status: "APPROVED" },
      select: {
        amount: true,
        payments: { where: { status: "PAID" }, select: { amount: true } },
      },
    }),
    () => db.loan.aggregate({
      _sum: { amount: true },
      where: {
        groupId,
        status: "PENDING",
        ...(excludePendingLoanId ? { id: { not: excludePendingLoanId } } : {}),
      },
    }),
  ];
  const results = [];
  if (db === prisma) {
    results.push(...await Promise.all(operations.map((operation) => operation())));
  } else {
    for (const operation of operations) results.push(await operation());
  }
  const [contributions, fines, loans, pendingLoans] = results;
  const outstandingLoans = loans.reduce((total, loan) => {
    const paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
    return total + Math.max(0, loan.amount - paid);
  }, 0);
  return Math.max(
    0,
    (contributions._sum.amount || 0)
      + (fines._sum.amount || 0)
      - outstandingLoans
      - (pendingLoans._sum.amount || 0)
  );
}

// Total a single membership has contributed (PAID only).
export async function memberContributed(membershipId) {
  const r = await prisma.contribution.aggregate({
    _sum: { amount: true },
    where: { membershipId, status: "PAID" },
  });
  return r._sum.amount || 0;
}

// Map of membershipId -> total PAID contributed, for a whole group in one query.
export async function contributedByMember(groupId) {
  const rows = await prisma.contribution.groupBy({
    by: ["membershipId"],
    where: { groupId, status: "PAID" },
    _sum: { amount: true },
  });
  const map = new Map();
  for (const r of rows) map.set(r.membershipId, r._sum.amount || 0);
  return map;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (d) => MONTHS[new Date(d).getMonth()];

// Build a { label, amount } series of PAID contributions bucketed by calendar
// month for the last `months` months (oldest first). Scope by group and,
// optionally, a single membership.
export async function monthlyContributionSeries({ groupId, membershipId, months = 6 }) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);

  const rows = await prisma.contribution.findMany({
    where: {
      groupId,
      status: "PAID",
      ...(membershipId ? { membershipId } : {}),
      createdAt: { gte: start },
    },
    select: { amount: true, createdAt: true },
  });

  // Seed every month in range with 0 so the chart has no gaps.
  const buckets = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    buckets.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: MONTHS[d.getMonth()], amount: 0 });
  }
  const index = new Map(buckets.map((b) => [b.key, b]));
  for (const r of rows) {
    const d = new Date(r.createdAt);
    const b = index.get(`${d.getFullYear()}-${d.getMonth()}`);
    if (b) b.amount += r.amount;
  }
  return buckets.map(({ label, amount }) => ({ label, amount: Math.round(amount) }));
}
