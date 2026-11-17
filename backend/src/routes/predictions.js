import { Router } from "express";
import { asyncHandler } from "../lib/http.js";
import { asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireMembership, getGroupOr404 } from "../lib/guards.js";
import { monthlyContributionSeries, monthLabel } from "../lib/finance.js";
import { forecastContributions } from "../services/ml.js";

const router = Router();
router.use(authRequired);

// GET /api/predictions/contribution?groupId=&scope=me -> { history, forecast, summary }
// scope=me forecasts the caller's own contributions; otherwise the whole group.
router.get(
  "/contribution",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireMembership(req.auth.id, groupId);
    const mine = req.query.scope === "me";

    const HISTORY_MONTHS = 6;
    const PERIODS = 3;

    const history = await monthlyContributionSeries({
      groupId,
      membershipId: mine ? membership.id : undefined,
      months: HISTORY_MONTHS,
    });

    // Labels for the months we're projecting into (calendar-aware).
    const now = new Date();
    const futureLabels = [];
    for (let k = 1; k <= PERIODS; k++) {
      futureLabels.push(monthLabel(new Date(now.getFullYear(), now.getMonth() + k, 1)));
    }

    const { forecast, summary } = await forecastContributions({
      history,
      periods: PERIODS,
      futureLabels,
    });

    // The UI renders `trend` as a signed fraction (arrow + percentage), so we
    // convert the model's descriptive trend into a number: next period vs. the
    // recent average.
    const amounts = history.map((h) => h.amount);
    const recentAvg = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
    const next = forecast[0]?.amount || 0;
    let trend = 0;
    if (recentAvg > 0) trend = (next - recentAvg) / recentAvg;
    else if (next > 0) trend = 1;
    trend = Math.max(-1, Math.min(1, Number(trend.toFixed(4))));

    res.json({
      history,
      forecast,
      summary: {
        nextPeriod: summary.nextPeriod, // KES
        trend, // signed fraction (-1..1)
        confidence: summary.confidence, // 0..1
        model: summary.model, // label shown under the confidence stat
      },
    });
  })
);

export default router;
