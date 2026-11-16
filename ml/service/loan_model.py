"""
Loan default-risk scorer.

Loads the user's *already-trained* artefacts (produced by
``pamoja_network_loanprediction.ipynb`` / ``pamoja_ai_training.ipynb``):

    loan_default_model.pkl   RandomForestClassifier (scikit-learn 1.5.1)
    scaler.pkl               StandardScaler fitted on the 10 training features
    feature_names.pkl        the exact feature order the model expects

Inference reproduces the notebook exactly:
    build a DataFrame with the 10 feature columns *in order*
    -> scaler.transform(df)
    -> model.predict_proba(X)[0][1]   == P(default)

Because the model was trained on mortgage-scale data, we blend that probability
with a chama-scale affordability score (see config.MODEL_WEIGHT) and return
both components so the number is explainable.
"""
from __future__ import annotations

from typing import Dict, Optional, Tuple

import numpy as np
import pandas as pd

from . import config

# The 10 features, in the order the model was trained on. This is the fallback
# if feature_names.pkl cannot be read; the pkl (when present) always wins.
DEFAULT_FEATURE_ORDER = [
    "loan_amount",
    "rate_of_interest",
    "Interest_rate_spread",
    "Upfront_charges",
    "term",
    "property_value",
    "income",
    "Credit_Score",
    "LTV",
    "dtir1",
]

# Medians of the training CSV — used to impute the mortgage-only features that a
# chama request cannot supply. Computed once from Loan_Default.csv.
TRAIN_MEDIANS: Dict[str, float] = {
    "loan_amount": 296500.0,
    "rate_of_interest": 3.99,
    "Interest_rate_spread": 0.3877,
    "Upfront_charges": 2622.89,
    "term": 360.0,
    "property_value": 418000.0,
    "income": 5760.0,
    "Credit_Score": 699.0,
    "LTV": 75.098577995,
    "dtir1": 39.0,
}


class LoanScorer:
    """Wraps the trained model + scaler and the chama feature mapping."""

    def __init__(self) -> None:
        self.model = None
        self.scaler = None
        self.feature_order = list(DEFAULT_FEATURE_ORDER)
        self.loaded = False
        self.load_error: Optional[str] = None
        self._load()

    # -- loading -----------------------------------------------------------
    def _load(self) -> None:
        try:
            import joblib

            self.model = joblib.load(config.MODEL_DIR / config.LOAN_MODEL_FILE)
            self.scaler = joblib.load(config.MODEL_DIR / config.LOAN_SCALER_FILE)
            try:
                names = joblib.load(config.MODEL_DIR / config.LOAN_FEATURES_FILE)
                if names is not None and len(names) > 0:
                    self.feature_order = list(names)
            except Exception:
                # feature_names.pkl is optional; keep the known-good default.
                pass
            self.loaded = True
        except Exception as exc:  # pragma: no cover - depends on runtime env
            self.load_error = f"{type(exc).__name__}: {exc}"
            self.loaded = False

    # -- feature mapping ---------------------------------------------------
    def build_features(self, req: Dict) -> Dict[str, float]:
        """Map an incoming request to the 10 model features.

        A request may arrive in two shapes:
          * chama fields: {amount, termMonths, monthlyIncome, ...}
          * raw features: {loan_amount, rate_of_interest, ..., dtir1}
        Raw features, when present, take precedence. Anything still missing is
        filled from the training medians so the scaler never sees a NaN.
        """
        amount = _first_num(req, "loan_amount", "amount")
        term = _first_num(req, "term", "termMonths")
        income = _first_num(req, "income", "monthlyIncome")

        feats: Dict[str, float] = {}
        for name in self.feature_order:
            raw = req.get(name)
            if _is_num(raw):
                feats[name] = float(raw)
                continue
            if name == "loan_amount" and _is_num(amount):
                feats[name] = float(amount)
            elif name == "term" and _is_num(term):
                feats[name] = float(term)
            elif name == "income" and _is_num(income):
                feats[name] = float(income)
            elif name == "dtir1" and _is_num(amount) and _is_num(term) and _is_num(income) and income and term:
                # Debt-to-income (%): monthly instalment / monthly income.
                feats[name] = float((amount / term) / income * 100.0)
            elif name == "LTV" and _is_num(amount):
                # With no property value on a chama loan, LTV is undefined; the
                # median keeps the feature neutral rather than fabricated.
                feats[name] = TRAIN_MEDIANS.get(name, 0.0)
            else:
                feats[name] = TRAIN_MEDIANS.get(name, 0.0)
        return feats

    # -- model probability -------------------------------------------------
    def model_probability(self, feats: Dict[str, float]) -> float:
        """P(default) from the trained RandomForest, exactly as the notebook."""
        if not self.loaded:
            raise RuntimeError(self.load_error or "loan model not loaded")
        df = pd.DataFrame([[feats[name] for name in self.feature_order]], columns=self.feature_order)
        X = self.scaler.transform(df)
        proba = self.model.predict_proba(X)[0]
        # Probability of the positive (default) class. Guard for single-class.
        classes = list(getattr(self.model, "classes_", [0, 1]))
        idx = classes.index(1) if 1 in classes else len(proba) - 1
        return float(proba[idx])

    # -- chama affordability ----------------------------------------------
    @staticmethod
    def chama_risk(req: Dict) -> float:
        """A 0..1 affordability risk on the chama scale.

        Mirrors the backend heuristic (src/services/ml.js): repayment burden
        against income + savings, plus how much of the pool the loan consumes.
        Returned even when the model is used, for transparency.
        """
        amount = _num(_first_num(req, "loan_amount", "amount"))
        term = _num(_first_num(req, "term", "termMonths"), 6.0)
        income = _num(_first_num(req, "income", "monthlyIncome"))
        contributed = _num(req.get("contributed"))
        pool = _num(req.get("poolBalance"))

        capacity = income * term * 0.35 + contributed * 0.5 + 1.0
        burden = amount / capacity
        pool_strain = amount / (pool + amount) if pool > 0 else 0.65
        raw = 0.62 * burden + 0.38 * pool_strain
        return float(min(0.98, max(0.02, round(raw, 4))))

    # -- public API --------------------------------------------------------
    def score(self, req: Dict) -> Tuple[float, str, float, float, Dict[str, float]]:
        """Return (final_score, model_id, model_probability, chama_risk, feats)."""
        feats = self.build_features(req)
        chama = self.chama_risk(req)

        if self.loaded:
            try:
                p = self.model_probability(feats)
                w = min(1.0, max(0.0, config.MODEL_WEIGHT))
                final = w * p + (1.0 - w) * chama
                model_id = "randomforest+chama" if w < 1.0 else "randomforest"
                return float(min(1.0, max(0.0, final))), model_id, p, chama, feats
            except Exception as exc:  # pragma: no cover
                # If inference fails at runtime, fall back rather than 500.
                self.load_error = f"{type(exc).__name__}: {exc}"

        # Model unavailable -> pure chama heuristic (matches backend fallback).
        return chama, "chama-heuristic", float("nan"), chama, feats


# --- small numeric helpers ------------------------------------------------
def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and not _isnan(v)


def _isnan(v) -> bool:
    try:
        return np.isnan(v)
    except (TypeError, ValueError):
        return False


def _num(v, default: float = 0.0) -> float:
    return float(v) if _is_num(v) else default


def _first_num(req: Dict, *keys: str):
    for k in keys:
        v = req.get(k)
        if _is_num(v):
            return v
    return None


# Instantiate once at import; FastAPI shares this single loaded model.
scorer = LoanScorer()
