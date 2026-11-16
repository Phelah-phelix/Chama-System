"""
Contribution forecaster.

There is no pre-trained contribution model (the app has no real chama ledger
yet — see ARCHITECTURE.md), so this fits a small **ridge-regularised linear
trend** to each request's history and projects it forward. Ridge (rather than
plain least squares) keeps the slope sensible when only two or three periods
are supplied, which is the common case for a young savings group.

Everything is closed-form NumPy, so it is deterministic and adds no dependency
beyond what the loan model already needs.

Response shape matches what the backend expects (src/services/ml.js):
    { forecast: [number, ...], summary: {nextPeriod, trend, confidence, model} }
The backend applies its own calendar month labels to these numbers, so we
return raw amounts rather than labelled objects.
"""
from __future__ import annotations

from typing import Dict, List

import numpy as np

# L2 penalty on the slope. Small, so a clear trend still comes through, but
# large enough to damp wild extrapolation from 2-3 noisy points.
RIDGE_LAMBDA = 1.0


def _fit_ridge_trend(y: np.ndarray) -> tuple[float, float]:
    """Return (intercept, slope) for a ridge-regularised fit of y over 0..n-1.

    The intercept is left unpenalised (we mean-centre x), only the slope is
    shrunk toward zero — standard practice so regularisation does not bias the
    level of the series.
    """
    n = len(y)
    if n == 0:
        return 0.0, 0.0
    if n == 1:
        return float(y[0]), 0.0

    x = np.arange(n, dtype=float)
    x_mean = x.mean()
    y_mean = y.mean()
    xc = x - x_mean
    denom = float((xc * xc).sum()) + RIDGE_LAMBDA
    slope = float((xc * (y - y_mean)).sum() / denom) if denom else 0.0
    intercept = float(y_mean - slope * x_mean)
    return intercept, slope


def forecast(history: List[Dict], periods: int = 3) -> Dict:
    amounts = [float(h["amount"]) for h in history if h.get("amount") is not None]
    y = np.array(amounts, dtype=float)
    n = len(y)

    intercept, slope = _fit_ridge_trend(y)
    mean = float(y.mean()) if n else 0.0

    forecast_points: List[float] = []
    for k in range(max(1, int(periods))):
        x = n + k
        val = max(0.0, intercept + slope * x)
        forecast_points.append(float(round(val)))

    # Confidence from the coefficient of variation (steadier history -> higher).
    if n:
        variance = float(((y - mean) ** 2).mean())
        cv = (variance ** 0.5) / mean if mean > 0 else 1.0
    else:
        cv = 1.0
    confidence = round(min(0.92, max(0.4, 0.9 - cv * 0.5)), 2)

    if slope > mean * 0.03:
        trend = "rising"
    elif slope < -mean * 0.03:
        trend = "falling"
    else:
        trend = "steady"

    return {
        "forecast": forecast_points,
        "summary": {
            "nextPeriod": forecast_points[0] if forecast_points else 0,
            "trend": trend,
            "confidence": confidence,
            "model": "ridge-linear-trend",
        },
    }
