"""
Pamoja Network — ML inference service.

A small FastAPI app the Express backend calls for loan default-risk scoring and
contribution forecasting. It loads the user's *already-trained* artefacts and
serves them behind three predict endpoints plus a health check.

Run (from the ml/ folder):
    uvicorn service.main:app --host 0.0.0.0 --port 8000
or:
    python -m service.main

Endpoints
    GET  /health              -> liveness + which models loaded
    POST /predict/loan        -> default-risk score for a loan application
    POST /predict/contribution-> forecast a member/group's next contributions
    POST /predict/anomaly     -> flag an unusual loan application
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import config
from . import contribution_model
from .anomaly_model import service as anomaly_service
from .loan_model import scorer as loan_scorer
from .schemas import (
    AnomalyRequest,
    AnomalyResponse,
    ContributionRequest,
    ContributionResponse,
    LoanRequest,
    LoanResponse,
)

app = FastAPI(
    title="Pamoja Network ML Service",
    version="1.0.0",
    description="Loan risk, contribution forecasting and anomaly detection for chama groups.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    """Liveness probe plus a snapshot of what actually loaded."""
    return {
        "status": "ok",
        "models": {
            "loan": {
                "loaded": loan_scorer.loaded,
                "error": loan_scorer.load_error,
                "features": loan_scorer.feature_order,
                "model_weight": config.MODEL_WEIGHT,
            },
            "anomaly": {
                "loaded": anomaly_service.detector is not None,
                "source": anomaly_service.source,
                "error": anomaly_service.error,
            },
            "contribution": {"loaded": True, "model": "ridge-linear-trend"},
        },
    }


@app.post("/predict/loan", response_model=LoanResponse)
def predict_loan(req: LoanRequest) -> LoanResponse:
    """Score a loan application's default risk.

    Accepts the backend's chama fields (amount, termMonths, monthlyIncome,
    contributed, poolBalance) and/or the raw 10 model features. Returns the
    blended score the app uses plus both components for transparency.
    """
    payload = req.model_dump(exclude_none=True)
    score, model_id, model_p, chama, feats = loan_scorer.score(payload)
    return LoanResponse(
        score=round(score, 4),
        band=config.band_for(score),
        model=model_id,
        model_probability=round(model_p, 4) if model_p == model_p else -1.0,  # NaN -> -1
        chama_risk=round(chama, 4),
        model_weight=config.MODEL_WEIGHT,
        features={k: round(float(v), 4) for k, v in feats.items()},
    )


@app.post("/predict/contribution", response_model=ContributionResponse)
def predict_contribution(req: ContributionRequest) -> ContributionResponse:
    """Forecast a member's or group's upcoming contributions.

    Returns raw predicted amounts; the backend applies calendar month labels.
    """
    history = [{"label": p.label, "amount": p.amount} for p in req.history]
    result = contribution_model.forecast(history, req.periods)
    return ContributionResponse(**result)


@app.post("/predict/anomaly", response_model=AnomalyResponse)
def predict_anomaly(req: AnomalyRequest) -> AnomalyResponse:
    """Flag a loan application that deviates from normal patterns."""
    payload = req.model_dump(exclude_none=True)
    result = anomaly_service.detect(payload)
    return AnomalyResponse(**result)


def main() -> None:
    import uvicorn

    uvicorn.run("service.main:app", host=config.HOST, port=config.PORT, reload=False)


if __name__ == "__main__":
    main()
