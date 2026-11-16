"""
Self-test / parity check for the Pamoja ML service.

Run this on the machine that has the trained models + scikit-learn installed
(the sandbox that built the app has neither, so parts will SKIP there):

    cd ml
    python service/self_test.py

It exercises the pure logic (feature mapping, contribution math) that runs
anywhere, and — when the models and sklearn are available — verifies the loan
scorer and anomaly detector behave the way the notebooks do. Nothing here
starts a server; it calls the same functions the API endpoints call.
"""
from __future__ import annotations

import math
import os
import sys

# Make `service` importable no matter the current directory.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from service import config, contribution_model  # noqa: E402
from service.anomaly_model import service as anomaly_service  # noqa: E402
from service.loan_model import scorer as loan_scorer  # noqa: E402

PASS, FAIL, SKIP = "PASS", "FAIL", "SKIP"
results = []


def record(name, status, detail=""):
    results.append((name, status, detail))
    icon = {"PASS": "✅", "FAIL": "❌", "SKIP": "⏭️"}[status]
    print(f"{icon} {status:4}  {name}" + (f"  — {detail}" if detail else ""))


def approx(a, b, tol=1e-6):
    return abs(a - b) <= tol


# ---------------------------------------------------------------------------
print("\n=== 1. Contribution forecast (pure NumPy, runs anywhere) ===")
try:
    hist = [
        {"label": "Jan", "amount": 1000},
        {"label": "Feb", "amount": 1100},
        {"label": "Mar", "amount": 1200},
    ]
    out = contribution_model.forecast(hist, periods=3)
    assert len(out["forecast"]) == 3, "expected 3 forecast points"
    assert all(isinstance(v, (int, float)) for v in out["forecast"]), "forecast items must be numbers"
    assert out["summary"]["trend"] == "rising", f"expected rising, got {out['summary']['trend']}"
    assert out["forecast"][0] >= 1200, "next period should extend an upward trend"
    record("contribution: rising trend projects upward", PASS,
           f"next={out['forecast'][0]}, conf={out['summary']['confidence']}")
except AssertionError as e:
    record("contribution: rising trend projects upward", FAIL, str(e))

try:
    flat = [{"label": f"M{i}", "amount": 500} for i in range(4)]
    out = contribution_model.forecast(flat, periods=2)
    assert out["summary"]["trend"] == "steady", f"expected steady, got {out['summary']['trend']}"
    assert out["forecast"][0] == 500, "flat history should forecast the same level"
    record("contribution: flat history stays steady", PASS,
           f"conf={out['summary']['confidence']}")
except AssertionError as e:
    record("contribution: flat history stays steady", FAIL, str(e))


# ---------------------------------------------------------------------------
print("\n=== 2. Loan feature mapping (5 chama fields -> 10 model features) ===")
try:
    req = {"amount": 15000, "termMonths": 6, "monthlyIncome": 40000,
           "contributed": 20000, "poolBalance": 100000}
    feats = loan_scorer.build_features(req)
    assert set(feats.keys()) == set(loan_scorer.feature_order), "must produce all 10 features"
    assert approx(feats["loan_amount"], 15000), "loan_amount<-amount"
    assert approx(feats["term"], 6), "term<-termMonths"
    assert approx(feats["income"], 40000), "income<-monthlyIncome"
    expected_dtir = (15000 / 6) / 40000 * 100  # 6.25
    assert approx(feats["dtir1"], expected_dtir, 1e-4), f"dtir1 should be {expected_dtir}"
    # Unsupplied mortgage features fall back to training medians.
    assert approx(feats["Credit_Score"], 699.0), "Credit_Score should median-impute"
    record("loan: 5->10 mapping + dtir1 + median impute", PASS,
           f"dtir1={feats['dtir1']:.2f}")
except AssertionError as e:
    record("loan: 5->10 mapping + dtir1 + median impute", FAIL, str(e))

try:
    # Chama affordability is bounded and monotonic-ish in amount.
    lo = loan_scorer.chama_risk({"amount": 5000, "termMonths": 12, "monthlyIncome": 50000,
                                 "contributed": 30000, "poolBalance": 200000})
    hi = loan_scorer.chama_risk({"amount": 90000, "termMonths": 3, "monthlyIncome": 50000,
                                 "contributed": 30000, "poolBalance": 200000})
    assert 0.0 <= lo <= 1.0 and 0.0 <= hi <= 1.0, "chama risk must be in [0,1]"
    assert hi > lo, "a bigger, shorter-term ask should be riskier"
    record("loan: chama affordability bounded & ordered", PASS, f"lo={lo}, hi={hi}")
except AssertionError as e:
    record("loan: chama affordability bounded & ordered", FAIL, str(e))


# ---------------------------------------------------------------------------
print("\n=== 3. Loan model inference (needs sklearn + model pkls) ===")
if not loan_scorer.loaded:
    record("loan: model loads & scores", SKIP, loan_scorer.load_error or "model not loaded")
else:
    try:
        req = {"amount": 15000, "termMonths": 6, "monthlyIncome": 40000,
               "contributed": 20000, "poolBalance": 100000}
        score, model_id, p, chama, feats = loan_scorer.score(req)
        assert 0.0 <= score <= 1.0, f"score out of range: {score}"
        assert 0.0 <= p <= 1.0, f"model probability out of range: {p}"
        assert config.band_for(score) in {"LOW", "MEDIUM", "HIGH"}
        # With default weight, score is the documented blend of p and chama.
        w = config.MODEL_WEIGHT
        expected = w * p + (1 - w) * chama
        assert approx(score, min(1.0, max(0.0, expected)), 1e-3), "score must equal the blend"
        record("loan: model loads & scores", PASS,
               f"score={score:.3f} band={config.band_for(score)} p={p:.3f} chama={chama:.3f} model={model_id}")
    except Exception as e:
        record("loan: model loads & scores", FAIL, f"{type(e).__name__}: {e}")


# ---------------------------------------------------------------------------
print("\n=== 4. Anomaly detector (needs sklearn + CSV or saved pkls) ===")
det = anomaly_service.detector
if det is None:
    record("anomaly: detector available", SKIP, anomaly_service.error or "detector not loaded")
else:
    record("anomaly: detector available", PASS, f"source={anomaly_service.source}")
    calib = det.calibration
    med = {c: calib[c]["median"] for c in ["loan_amount", "rate_of_interest", "income", "Credit_Score", "LTV"]}

    # Case A: typical loan near the medians -> should NOT alert.
    try:
        typical = {"loan_amount": med["loan_amount"], "rate_of_interest": med["rate_of_interest"],
                   "income": med["income"], "Credit_Score": med["Credit_Score"],
                   "LTV": med["LTV"], "term": 360}
        r = anomaly_service.detect(typical)
        assert r["alert"] is False, f"typical loan alerted: {r['details']}"
        record("anomaly: typical loan is normal", PASS, f"score={r['score']}")
    except AssertionError as e:
        record("anomaly: typical loan is normal", FAIL, str(e))

    # Case B: top-1% loan + bottom-1% credit + top-1% LTV -> should alert HIGH.
    try:
        extreme = {"loan_amount": calib["loan_amount"]["p99"], "rate_of_interest": med["rate_of_interest"],
                   "income": calib["income"]["p5"], "Credit_Score": calib["Credit_Score"]["p1"],
                   "LTV": calib["LTV"]["p99"], "term": 360}
        r = anomaly_service.detect(extreme)
        assert r["alert"] is True, "extreme loan should alert"
        record("anomaly: extreme loan alerts", PASS,
               f"severity={r['severity']} score={r['score']} details={len(r['details'])}")
    except AssertionError as e:
        record("anomaly: extreme loan alerts", FAIL, str(e))

    # Case C: undisclosed income -> should alert (rule).
    try:
        noincome = {"loan_amount": med["loan_amount"], "rate_of_interest": med["rate_of_interest"],
                    "income": 0, "Credit_Score": med["Credit_Score"], "LTV": med["LTV"], "term": 360}
        r = anomaly_service.detect(noincome)
        assert r["alert"] is True, "zero income should alert"
        record("anomaly: undisclosed income alerts", PASS, f"severity={r['severity']}")
    except AssertionError as e:
        record("anomaly: undisclosed income alerts", FAIL, str(e))

    # Case D: chama aliases (amount/monthlyIncome/termMonths) map correctly.
    try:
        aliased = {"amount": med["loan_amount"], "monthlyIncome": med["income"],
                   "rate_of_interest": med["rate_of_interest"], "Credit_Score": med["Credit_Score"],
                   "LTV": med["LTV"], "termMonths": 360}
        r = anomaly_service.detect(aliased)
        assert "score" in r, "aliased request should return a score"
        record("anomaly: chama aliases accepted", PASS, f"alert={r['alert']}")
    except AssertionError as e:
        record("anomaly: chama aliases accepted", FAIL, str(e))


# ---------------------------------------------------------------------------
print("\n=== Summary ===")
n_pass = sum(1 for _, s, _ in results if s == PASS)
n_fail = sum(1 for _, s, _ in results if s == FAIL)
n_skip = sum(1 for _, s, _ in results if s == SKIP)
print(f"{n_pass} passed, {n_fail} failed, {n_skip} skipped, {len(results)} total")
sys.exit(1 if n_fail else 0)
