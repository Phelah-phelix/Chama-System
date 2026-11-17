import { config } from "../config.js";

// ---------------------------------------------------------------------------
// ML client. When ML_SERVICE_URL is configured the loan-risk and contribution-
// forecast calls hit the FastAPI service built in the ML phase. Otherwise a
// transparent, deterministic heuristic runs so the product works today.
// ---------------------------------------------------------------------------

async function callMl(path, body, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.ml.url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`ML service ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const bandFor = (score) => (score < 0.34 ? "LOW" : score < 0.67 ? "MEDIUM" : "HIGH");

// --- Loan default-risk scoring ---------------------------------------------
export async function scoreLoan(features) {
  const { amount, termMonths, monthlyIncome = 0, contributed = 0, poolBalance = 0 } = features;

  if (config.ml.enabled) {
    try {
      const r = await callMl("/predict/loan", features);
      const score = clamp(Number(r.score ?? r.riskScore), 0, 1);
      if (!Number.isNaN(score)) return { score, band: r.band || r.riskBand || bandFor(score), model: r.model || "ml-service" };
    } catch (e) {
      console.warn("[ml] loan scoring fell back to heuristic:", e.message);
    }
  }

  // Heuristic: repayment burden relative to income + savings, plus how much of
  // the pool the loan would consume.
  const capacity = monthlyIncome * termMonths * 0.35 + contributed * 0.5 + 1;
  const burden = amount / capacity; // >1 means the ask exceeds capacity
  const poolStrain = poolBalance > 0 ? amount / (poolBalance + amount) : 0.65;
  const raw = 0.62 * burden + 0.38 * poolStrain;
  const score = clamp(Number(raw.toFixed(4)), 0.02, 0.98);
  return { score, band: bandFor(score), model: "heuristic" };
}

export async function detectLoanAnomaly(features) {
  if (!config.ml.enabled) return null;
  try {
    return await callMl("/predict/anomaly", features);
  } catch (e) {
    console.warn("[ml] loan anomaly detection unavailable:", e.message);
    return null;
  }
}

// --- Contribution forecasting ----------------------------------------------
export async function forecastContributions({ history, periods = 3, futureLabels = [] }) {
  if (config.ml.enabled) {
    try {
      const r = await callMl("/predict/contribution", { history, periods });
      if (Array.isArray(r.forecast)) {
        const forecast = r.forecast.map((f, i) =>
          typeof f === "number" ? { label: futureLabels[i] || `+${i + 1}`, amount: Math.round(f) } : f
        );
        return {
          forecast,
          summary: r.summary || {
            nextPeriod: forecast[0]?.amount || 0,
            trend: "steady",
            confidence: 0.7,
            model: r.model || "ml-service",
          },
        };
      }
    } catch (e) {
      console.warn("[ml] forecast fell back to heuristic:", e.message);
    }
  }

  // Heuristic: least-squares linear trend over the history, projected forward
  // and floored at zero. Confidence shrinks with volatility.
  const y = history.map((h) => h.amount);
  const n = y.length;
  const mean = n ? y.reduce((a, b) => a + b, 0) / n : 0;

  let slope = 0;
  let intercept = mean;
  if (n >= 2) {
    const xMean = (n - 1) / 2;
    let num = 0;
    let den = 0;
    y.forEach((v, i) => {
      num += (i - xMean) * (v - mean);
      den += (i - xMean) ** 2;
    });
    slope = den ? num / den : 0;
    intercept = mean - slope * xMean;
  }

  const forecast = [];
  for (let k = 0; k < periods; k++) {
    const x = n + k;
    const val = Math.max(0, intercept + slope * x);
    forecast.push({ label: futureLabels[k] || `+${k + 1}`, amount: Math.round(val) });
  }

  // Confidence from the coefficient of variation (lower variation -> higher).
  const variance = n ? y.reduce((a, v) => a + (v - mean) ** 2, 0) / n : 0;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
  const confidence = Number(clamp(0.9 - cv * 0.5, 0.4, 0.92).toFixed(2));

  const trend = slope > mean * 0.03 ? "rising" : slope < -mean * 0.03 ? "falling" : "steady";

  return {
    forecast,
    summary: {
      nextPeriod: forecast[0]?.amount || 0,
      trend,
      confidence,
      model: "linear-trend (heuristic)",
    },
  };
}
