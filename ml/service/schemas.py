"""
Pydantic request/response schemas for the Pamoja ML service.

Targets Pydantic v2 (pinned in requirements.txt). The loan and anomaly request
models accept BOTH:
  * the 5 chama fields the Express backend sends
    ({amount, termMonths, monthlyIncome, contributed, poolBalance}), and
  * the raw model feature names used in the notebooks
    ({loan_amount, rate_of_interest, ..., dtir1})
so the same endpoint serves the live app and ad-hoc notebook-style testing.
Unknown keys are ignored.
"""
from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class LoanRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    # --- Chama fields (from the backend) ---
    amount: Optional[float] = Field(default=None, description="Loan amount requested (KES)")
    termMonths: Optional[float] = Field(default=None, description="Repayment term in months")
    monthlyIncome: Optional[float] = Field(default=None, description="Member's monthly income (KES)")
    contributed: Optional[float] = Field(default=None, description="Member's total paid contributions (KES)")
    poolBalance: Optional[float] = Field(default=None, description="Group pool balance (KES)")

    # --- Raw model features (optional; used for direct/full-feature calls) ---
    loan_amount: Optional[float] = None
    rate_of_interest: Optional[float] = None
    Interest_rate_spread: Optional[float] = None
    Upfront_charges: Optional[float] = None
    term: Optional[float] = None
    property_value: Optional[float] = None
    income: Optional[float] = None
    Credit_Score: Optional[float] = None
    LTV: Optional[float] = None
    dtir1: Optional[float] = None


class LoanResponse(BaseModel):
    score: float = Field(..., description="Final 0..1 default-risk score used by the app")
    band: str = Field(..., description="LOW | MEDIUM | HIGH")
    model: str = Field(..., description="Identifier of the scorer that produced the score")
    model_probability: float = Field(..., description="Raw P(default) from the trained RandomForest")
    chama_risk: float = Field(..., description="Chama-scale affordability risk (0..1)")
    model_weight: float = Field(..., description="Blend weight applied to the model probability")
    features: dict = Field(..., description="The 10 feature values fed to the model")


class ContributionPoint(BaseModel):
    label: str
    amount: float


class ContributionRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    history: List[ContributionPoint] = Field(default_factory=list)
    periods: int = 3


class ContributionSummary(BaseModel):
    nextPeriod: float
    trend: str
    confidence: float
    model: str


class ContributionResponse(BaseModel):
    # Raw predicted amounts, one per future period. The backend applies its own
    # calendar-aware month labels (it sends only {history, periods}), so we
    # return numbers rather than objects — this also keeps the ML-on and ML-off
    # paths producing identical labels. See src/services/ml.js.
    forecast: List[float]
    summary: ContributionSummary


class AnomalyRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    # Loan-application anomaly detection (as trained in the notebook).
    loan_amount: Optional[float] = None
    amount: Optional[float] = None  # chama alias for loan_amount
    rate_of_interest: Optional[float] = None
    income: Optional[float] = None
    monthlyIncome: Optional[float] = None  # chama alias for income
    Credit_Score: Optional[float] = None
    LTV: Optional[float] = None
    term: Optional[float] = None
    termMonths: Optional[float] = None  # chama alias for term


class AnomalyResponse(BaseModel):
    alert: bool
    severity: str
    reason: str
    details: List[str]
    score: float = Field(..., description="0..1 anomaly score (higher = more unusual)")
