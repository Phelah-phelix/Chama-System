"""
Configuration for the Pamoja ML inference service.

Everything is resolved relative to the ``ml/`` folder so the service works no
matter where uvicorn is launched from, and every value can be overridden with
an environment variable (see ``.env.example``).
"""
from __future__ import annotations

import os
from pathlib import Path

# ml/service/config.py  ->  ml/  is two parents up.
SERVICE_DIR = Path(__file__).resolve().parent
ML_DIR = SERVICE_DIR.parent

MODEL_DIR = Path(os.getenv("PAMOJA_MODEL_DIR", ML_DIR / "models"))
DATA_CSV = Path(os.getenv("PAMOJA_DATA_CSV", ML_DIR / "data" / "Loan_Default.csv"))

# Filenames produced by the training notebooks.
LOAN_MODEL_FILE = os.getenv("PAMOJA_LOAN_MODEL", "loan_default_model.pkl")
LOAN_SCALER_FILE = os.getenv("PAMOJA_LOAN_SCALER", "scaler.pkl")
LOAN_FEATURES_FILE = os.getenv("PAMOJA_LOAN_FEATURES", "feature_names.pkl")

# Optional pre-saved anomaly artefacts (produced by the anomaly notebook's
# "SAVE MODELS" cell). When absent, the detector is rebuilt from the CSV with
# the notebook's exact settings (random_state=42), which is deterministic.
ANOMALY_MODEL_FILE = "anomaly_detector.pkl"
ANOMALY_SCALER_FILE = "anomaly_scaler.pkl"
ANOMALY_FEATURES_FILE = "anomaly_features.pkl"

# ---------------------------------------------------------------------------
# Loan scoring calibration
# ---------------------------------------------------------------------------
# The uploaded loan model is trained on the public Loan_Default dataset, whose
# scale is mortgage-sized (median loan ~296,500; median monthly income ~5,760).
# A chama micro-loan (a few thousand KES against a ~40k monthly income) sits far
# outside that training distribution, so the raw model probability alone is not
# a reliable ranking for micro-loans. We therefore blend the model's probability
# with a chama-scale affordability score. MODEL_WEIGHT controls the mix:
#   1.0 -> pure model probability (matches the notebook's predict_proba)
#   0.0 -> pure chama affordability heuristic (matches the backend fallback)
# The response always returns both components, so the blend is fully transparent.
MODEL_WEIGHT = float(os.getenv("PAMOJA_MODEL_WEIGHT", "0.6"))

# Risk bands — identical thresholds to the backend (src/services/ml.js `bandFor`).
BAND_LOW_MAX = 0.34
BAND_MEDIUM_MAX = 0.67

# Server
HOST = os.getenv("PAMOJA_ML_HOST", "0.0.0.0")
PORT = int(os.getenv("PAMOJA_ML_PORT", "8000"))
# CORS: the Express backend is the only caller, but allow the Next.js origin too
# for anyone who wants to call the service directly from a browser during dev.
CORS_ORIGINS = os.getenv(
    "PAMOJA_ML_CORS",
    "http://localhost:3000,http://localhost:4000",
).split(",")


def band_for(score: float) -> str:
    """Map a 0..1 risk score to LOW / MEDIUM / HIGH (same cut-offs as backend)."""
    if score < BAND_LOW_MAX:
        return "LOW"
    if score < BAND_MEDIUM_MAX:
        return "MEDIUM"
    return "HIGH"
