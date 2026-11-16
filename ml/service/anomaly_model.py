"""
Anomaly detector.

Faithfully reproduces the ``AnomalyDetector`` from
``pamoja_network_anomalydetection.ipynb``. Two load paths:

  1. If the notebook's saved artefacts are present in ``ml/models/``
     (anomaly_detector.pkl, anomaly_scaler.pkl, anomaly_features.pkl,
      anomaly_train_stats.pkl, anomaly_calibration.pkl, anomaly_defaults.pkl,
      anomaly_credit_range.pkl) they are loaded directly.

  2. Otherwise the detector is rebuilt from ``Loan_Default.csv`` using the
     notebook's exact settings — train_test_split(test_size=0.2,
     random_state=42), RobustScaler, IsolationForest(contamination=0.03,
     n_estimators=200, bootstrap=True, random_state=42). This is deterministic,
     so a rebuild matches the trained artefacts.

The detector operates on mortgage-scale loan applications (its training
domain). The Express backend's live contribution-anomaly check remains the
heuristic in src/services/anomaly.js; this endpoint exposes the trained model
for loan-application screening and notebook-parity testing.
"""
from __future__ import annotations

import math
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from . import config

REQUIRED_COLUMNS = ["loan_amount", "rate_of_interest", "income", "Credit_Score", "LTV", "term"]

FEATURE_COLS = [
    "loan_amount", "rate_of_interest", "income", "Credit_Score", "LTV",
    "debt_to_income", "income_to_loan", "ltv_ratio",
    "risk_score", "payment_burden", "combined_risk", "term",
]

CONTAMINATION = 0.03


# ---------------------------------------------------------------------------
# Notebook helpers (ported verbatim in behaviour)
# ---------------------------------------------------------------------------
def derive_calibration(data: pd.DataFrame) -> Dict[str, Dict[str, float]]:
    calib: Dict[str, Dict[str, float]] = {}
    for col in REQUIRED_COLUMNS:
        series = data[col].dropna()
        calib[col] = {
            "min": float(series.min()),
            "max": float(series.max()),
            "median": float(series.median()),
            "p1": float(series.quantile(0.01)),
            "p5": float(series.quantile(0.05)),
            "p95": float(series.quantile(0.95)),
            "p99": float(series.quantile(0.99)),
        }
    return calib


def create_features(data, defaults, credit_range, stats=None):
    df_copy = data.copy()
    for col in REQUIRED_COLUMNS:
        df_copy[col] = df_copy[col].fillna(defaults[col])

    df_copy["debt_to_income"] = df_copy["loan_amount"] / (df_copy["income"] + 1)
    df_copy["income_to_loan"] = df_copy["income"] / (df_copy["loan_amount"] + 1)
    df_copy["ltv_ratio"] = df_copy["LTV"] / 100

    cmin, cmax = credit_range
    credit_risk_frac = (cmax - df_copy["Credit_Score"]) / (cmax - cmin)
    credit_risk_frac = credit_risk_frac.clip(0, 1)

    df_copy["risk_score"] = credit_risk_frac * (df_copy["loan_amount"] / 100000)
    df_copy["payment_burden"] = df_copy["loan_amount"] / (df_copy["term"] * df_copy["income"] / 12 + 1)

    computed_stats = {}
    for col in ["loan_amount", "income", "Credit_Score", "LTV"]:
        if stats is not None:
            mean, std = stats[col]
        else:
            mean, std = df_copy[col].mean(), df_copy[col].std()
        computed_stats[col] = (mean, std)
        df_copy[f"{col}_zscore"] = (df_copy[col] - mean) / (std + 1)

    df_copy["combined_risk"] = (
        df_copy["loan_amount_zscore"] * 0.3
        + credit_risk_frac * 0.3
        + df_copy["ltv_ratio"] * 0.2
        + df_copy["debt_to_income"] / 10 * 0.2
    )

    return df_copy[FEATURE_COLS], computed_stats


# ---------------------------------------------------------------------------
# Detector (ported from the notebook)
# ---------------------------------------------------------------------------
class AnomalyDetector:
    def __init__(self, model, scaler, feature_names, threshold,
                 train_stats, defaults, credit_range, calibration):
        self.model = model
        self.scaler = scaler
        self.feature_names = feature_names
        self.threshold = threshold
        self.train_stats = train_stats
        self.median_values = defaults
        self.credit_range = credit_range
        self.calibration = calibration

    def detect(self, loan_data: Dict) -> Dict:
        violations = self._check_rules(loan_data)
        if violations:
            return {
                "alert": True,
                "severity": "HIGH" if len(violations) >= 3 else "MEDIUM",
                "reason": "Rule violation detected",
                "details": violations,
            }

        features = self._create_features(loan_data)
        features_df = pd.DataFrame([features])[self.feature_names]
        try:
            scaled = self.scaler.transform(features_df)
            pred = self.model.predict(scaled)[0]
            score = self.model.score_samples(scaled)[0]
            if pred == -1 or score < self.threshold:
                return {
                    "alert": True,
                    "severity": "MEDIUM",
                    "reason": "Unusual pattern detected",
                    "details": ["Loan deviates from normal patterns"],
                    "_score": float(score),
                }
            return {
                "alert": False,
                "severity": "NONE",
                "reason": "Loan appears normal",
                "details": [],
                "_score": float(score),
            }
        except Exception as exc:  # pragma: no cover
            return {
                "alert": False,
                "severity": "NONE",
                "reason": "Loan appears normal",
                "details": [f"ML scoring skipped: {exc}"],
            }

    def _get_value(self, data, key, alt_key=None):
        if alt_key is not None and alt_key in data:
            return data[alt_key]
        return data.get(key, self.median_values[key])

    def _create_features(self, data) -> Dict[str, float]:
        loan = self._get_value(data, "loan_amount", "loan_Amount")
        interest = self._get_value(data, "rate_of_interest")
        income = self._get_value(data, "income")
        credit = self._get_value(data, "Credit_Score", "credit_score")
        ltv = self._get_value(data, "LTV", "ltv")
        term = self._get_value(data, "term")

        debt_to_income = loan / (income + 1)
        income_to_loan = income / (loan + 1)
        ltv_ratio = ltv / 100
        cmin, cmax = self.credit_range
        credit_risk_frac = min(max((cmax - credit) / (cmax - cmin), 0), 1)
        risk_score = credit_risk_frac * (loan / 100000)
        payment_burden = loan / (term * income / 12 + 1)

        loan_mean, loan_std = self.train_stats["loan_amount"]
        loan_amount_zscore = (loan - loan_mean) / (loan_std + 1)

        combined_risk = (
            loan_amount_zscore * 0.3
            + credit_risk_frac * 0.3
            + ltv_ratio * 0.2
            + debt_to_income / 10 * 0.2
        )

        return {
            "loan_amount": loan, "rate_of_interest": interest, "income": income,
            "Credit_Score": credit, "LTV": ltv,
            "debt_to_income": debt_to_income, "income_to_loan": income_to_loan,
            "ltv_ratio": ltv_ratio, "risk_score": risk_score,
            "payment_burden": payment_burden, "combined_risk": combined_risk,
            "term": term,
        }

    def _check_rules(self, data) -> List[str]:
        violations: List[str] = []
        loan = self._get_value(data, "loan_amount", "loan_Amount")
        income = data.get("income", data.get("Income", None))
        credit = self._get_value(data, "Credit_Score", "credit_score")
        ltv = self._get_value(data, "LTV", "ltv")
        interest = self._get_value(data, "rate_of_interest")
        c = self.calibration

        if loan >= c["loan_amount"]["p99"]:
            violations.append(f"Loan amount {loan:,.0f} is in the top 1% observed (p99: {c['loan_amount']['p99']:,.0f})")
        elif loan >= c["loan_amount"]["p95"]:
            violations.append(f"Loan amount {loan:,.0f} is in the top 5% observed (p95: {c['loan_amount']['p95']:,.0f})")

        if income is None or income <= 0:
            if loan > 0:
                violations.append("Income is missing or zero for a nonzero loan amount")
        else:
            debt_ratio = loan / income
            median_dti = c["loan_amount"]["median"] / max(c["income"]["median"], 1)
            if debt_ratio >= median_dti * 4:
                violations.append(f"Debt-to-income ratio {debt_ratio:.1f}x is far above the typical {median_dti:.1f}x")
            elif debt_ratio >= median_dti * 2:
                violations.append(f"Debt-to-income ratio {debt_ratio:.1f}x is well above the typical {median_dti:.1f}x")

        if credit <= c["Credit_Score"]["p1"]:
            violations.append(f"Credit score {credit:.0f} is in the bottom 1% observed (p1: {c['Credit_Score']['p1']:.0f})")
        elif credit <= c["Credit_Score"]["p5"]:
            violations.append(f"Credit score {credit:.0f} is in the bottom 5% observed (p5: {c['Credit_Score']['p5']:.0f})")

        if ltv >= c["LTV"]["p99"]:
            violations.append(f"LTV {ltv:.1f}% is in the top 1% observed (p99: {c['LTV']['p99']:.1f}%)")
        elif ltv >= c["LTV"]["p95"]:
            violations.append(f"LTV {ltv:.1f}% is in the top 5% observed (p95: {c['LTV']['p95']:.1f}%)")

        if interest > 0:
            if interest >= c["rate_of_interest"]["p99"]:
                violations.append(f"Interest rate {interest:.2f}% is in the top 1% observed (p99: {c['rate_of_interest']['p99']:.2f}%)")
            elif interest <= c["rate_of_interest"]["p1"]:
                violations.append(f"Interest rate {interest:.2f}% is in the bottom 1% observed (p1: {c['rate_of_interest']['p1']:.2f}%)")

        return violations


# ---------------------------------------------------------------------------
# Service wrapper: load-or-rebuild + chama alias mapping + numeric score
# ---------------------------------------------------------------------------
CHAMA_ALIASES = {"amount": "loan_amount", "monthlyIncome": "income", "termMonths": "term"}


class AnomalyService:
    def __init__(self) -> None:
        self.detector: Optional[AnomalyDetector] = None
        self.source: str = "unloaded"
        self.error: Optional[str] = None
        self._init()

    def _init(self) -> None:
        try:
            if self._all_artefacts_present():
                self._load_saved()
                self.source = "saved-pkl"
            else:
                self._rebuild_from_csv()
                self.source = "rebuilt-from-csv"
        except Exception as exc:  # pragma: no cover - runtime/env dependent
            self.error = f"{type(exc).__name__}: {exc}"
            self.detector = None

    def _artefact(self, name: str):
        return config.MODEL_DIR / name

    def _all_artefacts_present(self) -> bool:
        needed = [
            "anomaly_detector.pkl", "anomaly_scaler.pkl", "anomaly_features.pkl",
            "anomaly_train_stats.pkl", "anomaly_calibration.pkl",
            "anomaly_defaults.pkl", "anomaly_credit_range.pkl",
        ]
        return all(self._artefact(n).exists() for n in needed)

    def _load_saved(self) -> None:
        import joblib

        model = joblib.load(self._artefact("anomaly_detector.pkl"))
        scaler = joblib.load(self._artefact("anomaly_scaler.pkl"))
        feature_names = joblib.load(self._artefact("anomaly_features.pkl"))
        train_stats = joblib.load(self._artefact("anomaly_train_stats.pkl"))
        calibration = joblib.load(self._artefact("anomaly_calibration.pkl"))
        defaults = joblib.load(self._artefact("anomaly_defaults.pkl"))
        credit_range = joblib.load(self._artefact("anomaly_credit_range.pkl"))

        # Threshold = 1st percentile of train score_samples. Recompute if the
        # scaled training matrix was also saved; otherwise use the model offset.
        threshold = self._load_threshold(model, scaler, feature_names)
        self.detector = AnomalyDetector(
            model, scaler, feature_names, threshold,
            train_stats, defaults, credit_range, calibration,
        )

    def _load_threshold(self, model, scaler, feature_names) -> float:
        import joblib

        xpath = self._artefact("anomaly_train_scaled.pkl")
        if xpath.exists():
            X = joblib.load(xpath)
            return float(np.percentile(model.score_samples(X), 1))
        # Fall back to the model's own decision offset (predict boundary).
        return float(getattr(model, "offset_", -0.5))

    def _rebuild_from_csv(self) -> None:
        from sklearn.ensemble import IsolationForest
        from sklearn.impute import SimpleImputer
        from sklearn.model_selection import train_test_split
        from sklearn.preprocessing import RobustScaler

        if not config.DATA_CSV.exists():
            raise FileNotFoundError(
                f"No saved anomaly artefacts and training CSV not found at {config.DATA_CSV}. "
                "Either run the anomaly notebook's SAVE cell, or place Loan_Default.csv in ml/data/."
            )

        df = pd.read_csv(config.DATA_CSV)
        missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
        if missing:
            raise ValueError(f"Loan_Default.csv missing required columns: {missing}")

        df_train_raw, _ = train_test_split(df, test_size=0.2, random_state=42)
        calibration = derive_calibration(df_train_raw)
        defaults = {col: calibration[col]["median"] for col in REQUIRED_COLUMNS}
        credit_range = (calibration["Credit_Score"]["min"], calibration["Credit_Score"]["max"])

        imputer = SimpleImputer(strategy="median")
        df_train_imputed = pd.DataFrame(
            imputer.fit_transform(df_train_raw[REQUIRED_COLUMNS]),
            columns=REQUIRED_COLUMNS, index=df_train_raw.index,
        )
        X_train_feat, train_stats = create_features(df_train_imputed, defaults, credit_range)

        scaler = RobustScaler()
        X_train_scaled = scaler.fit_transform(X_train_feat)

        model = IsolationForest(
            contamination=CONTAMINATION, random_state=42,
            n_estimators=200, bootstrap=True,
        )
        model.fit(X_train_scaled)
        threshold = float(np.percentile(model.score_samples(X_train_scaled), 1))

        self.detector = AnomalyDetector(
            model, scaler, X_train_feat.columns.tolist(), threshold,
            train_stats, defaults, credit_range, calibration,
        )

    # -- public API --------------------------------------------------------
    @staticmethod
    def _map_request(req: Dict) -> Dict:
        """Apply chama aliases (amount->loan_amount etc.) without clobbering
        an explicit raw feature if the caller supplied both."""
        mapped = dict(req)
        for alias, canonical in CHAMA_ALIASES.items():
            if mapped.get(canonical) is None and mapped.get(alias) is not None:
                mapped[canonical] = mapped[alias]
        return {k: v for k, v in mapped.items() if v is not None}

    def detect(self, req: Dict) -> Dict:
        if self.detector is None:
            return {
                "alert": False,
                "severity": "NONE",
                "reason": "Anomaly model unavailable",
                "details": [self.error or "detector not loaded"],
                "score": 0.0,
            }
        mapped = self._map_request(req)
        result = self.detector.detect(mapped)
        result["score"] = self._numeric_score(result)
        result.pop("_score", None)
        return result

    def _numeric_score(self, result: Dict) -> float:
        """Collapse the detector's decision into a single 0..1 anomaly score."""
        if result.get("alert"):
            return 0.9 if result.get("severity") == "HIGH" else 0.65
        # Normal: derive a mild score from the IsolationForest margin.
        s = result.get("_score")
        thr = getattr(self.detector, "threshold", None)
        if s is None or thr is None:
            return 0.15
        margin = thr - s  # >0 means more anomalous than the 1st-percentile cut
        val = 0.5 + 0.5 * math.tanh(margin * 4.0)
        return round(min(0.6, max(0.02, val)), 3)


# Build once at import; shared across requests.
service = AnomalyService()
