import { prisma } from "../db.js";

// ---------------------------------------------------------------------------
// Lightweight anomaly detection over contributions. A payment is flagged when
// it is far larger than what the group normally sees (a simple statistical
// outlier rule). The ML phase can later replace `evaluate` with a model call;
// the shape returned here is what the loans/announcements pages render.
// ---------------------------------------------------------------------------

const OUTLIER_MULTIPLE = 3; // >= 3x the baseline is suspicious

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Baseline = the group's expected contribution, or its running average, floored.
async function baselineFor(groupId, expectedAmount) {
  const agg = await prisma.contribution.aggregate({
    _avg: { amount: true },
    where: { groupId, status: "PAID" },
  });
  const avg = agg._avg.amount || 0;
  return Math.max(expectedAmount || 0, avg, 1);
}

/**
 * Decide whether a single amount is anomalous for a group.
 * Returns { flagged, reason, score }.
 */
export async function evaluate({ groupId, amount, expectedAmount }) {
  const baseline = await baselineFor(groupId, expectedAmount);
  const ratio = amount / baseline;
  if (ratio >= OUTLIER_MULTIPLE) {
    return {
      flagged: true,
      reason: `Payment is ${ratio.toFixed(1)}× the group's usual contribution`,
      score: Number(clamp((ratio - 1) / 8 + 0.4, 0.5, 0.99).toFixed(2)),
      baseline,
      ratio,
    };
  }
  return { flagged: false, reason: "", score: Number(clamp(ratio / 8, 0, 0.3).toFixed(2)), baseline, ratio };
}

/**
 * List the flagged contributions for a group, shaped for the UI:
 * [{ id, memberName, amount, reason, score }].
 */
export async function listAnomalies(groupId) {
  const [flagged, flaggedLoans] = await Promise.all([
    prisma.contribution.findMany({
      where: { groupId, flagged: true },
      include: { membership: { include: { user: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.loan.findMany({
      where: {
        groupId,
        OR: [
          { anomalyFlag: true },
          { riskBand: "HIGH", status: "REJECTED" },
        ],
      },
      include: { membership: { include: { user: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const baseline = flagged.length ? await baselineFor(groupId, 0) : 1;
  const contributionAnomalies = flagged.map((c) => {
    const ratio = c.amount / baseline;
    return {
      id: `contribution-${c.id}`,
      memberName: c.membership?.user?.name || "Member",
      amount: c.amount,
      reason: `Payment is ${ratio.toFixed(1)}× the group's average contribution`,
      score: Number(clamp((ratio - 1) / 8 + 0.4, 0.5, 0.99).toFixed(2)),
      createdAt: c.createdAt,
    };
  });
  const loanAnomalies = flaggedLoans.map((loan) => ({
    id: `loan-${loan.id}`,
    memberName: loan.membership?.user?.name || "Member",
    amount: loan.amount,
    reason: [
      loan.anomalyFlag ? `Anomaly detected (${loan.anomalySeverity}): ${loan.anomalyReason}` : null,
      loan.riskBand === "HIGH" && loan.status === "REJECTED"
        ? `High default risk (${Math.round(loan.riskScore * 100)}%); automatically rejected.`
        : null,
    ].filter(Boolean).join(" "),
    score: loan.anomalyFlag ? loan.anomalyScore : loan.riskScore,
    createdAt: loan.createdAt,
  }));

  return [...contributionAnomalies, ...loanAnomalies].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );
}
