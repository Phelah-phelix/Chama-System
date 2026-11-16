# Pamoja Network — ML Inference Service

A small [FastAPI](https://fastapi.tiangolo.com/) service that serves the
project's **already-trained** models to the Express backend. It does not train
anything at request time — it loads the pickles produced by the notebooks in
`../notebooks/` and exposes them behind a stable HTTP contract.

```
backend (Node/Express)  ──POST /predict/loan─────▶  this service ──▶ RandomForest + scaler
                        ──POST /predict/contribution▶               ridge linear trend
                        ──POST /predict/anomaly────▶               IsolationForest + rules
```

## What loads from where

| Endpoint | Model | Artefacts (in `../models/`) |
|----------|-------|------------------------------|
| `POST /predict/loan` | `RandomForestClassifier` | `loan_default_model.pkl`, `scaler.pkl`, `feature_names.pkl` |
| `POST /predict/contribution` | Ridge linear trend (fit per request) | *(none — closed-form NumPy)* |
| `POST /predict/anomaly` | `IsolationForest` + rule engine | `anomaly_*.pkl` if present, else rebuilt from `../data/Loan_Default.csv` |
| `GET  /health` | — | reports what actually loaded |

## Run it

```bash
cd ml
python -m venv .venv && source .venv/bin/activate
pip install -r service/requirements.txt      # scikit-learn is pinned to 1.5.1

# optional: cp service/.env.example service/.env  and edit
uvicorn service.main:app --host 0.0.0.0 --port 8000
```

Then point the backend at it (in `backend/.env`):

```
ML_SERVICE_URL=http://localhost:8000
```

The backend already falls back to a transparent heuristic when the service is
unreachable, so the app keeps working if you don't run this — but with the
service up, loan scores come from your trained model.

> **Version pin:** `scikit-learn==1.5.1` in `requirements.txt` matches the
> version the pickles were saved with. Loading them under a different build can
> warn or fail. Keep the pin unless you retrain and re-pickle.

## The loan endpoint, and why it blends

`POST /predict/loan` accepts the five fields the backend sends
(`amount`, `termMonths`, `monthlyIncome`, `contributed`, `poolBalance`) and maps
them onto the ten features the model was trained on:

| Model feature | Source |
|---------------|--------|
| `loan_amount` | ← `amount` |
| `term` | ← `termMonths` |
| `income` | ← `monthlyIncome` |
| `dtir1` | computed: `(amount / termMonths) / monthlyIncome × 100` |
| `rate_of_interest`, `Interest_rate_spread`, `Upfront_charges`, `property_value`, `Credit_Score`, `LTV` | median-imputed from the training data |

The model was trained on a public **mortgage** dataset (median loan ≈ 296,500;
median monthly income ≈ 5,760). A chama micro-loan (a few thousand KES against a
~40k income) sits far outside that distribution, so the raw probability alone
would barely move. The service therefore returns a **blend**:

```
score = MODEL_WEIGHT × model_probability + (1 − MODEL_WEIGHT) × chama_risk
```

`chama_risk` is the same affordability heuristic the backend uses (repayment
burden vs. income + savings, plus pool strain). `MODEL_WEIGHT` defaults to `0.6`
and is configurable via `PAMOJA_MODEL_WEIGHT` — set it to `1.0` for the pure
model probability (exactly the notebook's `predict_proba`), or `0.0` for the
pure heuristic. Every response includes `model_probability`, `chama_risk`,
`model_weight` and the full `features` dict, so the number is always explainable.

### Example

```bash
curl -s localhost:8000/predict/loan -H 'content-type: application/json' -d '{
  "amount": 15000, "termMonths": 6, "monthlyIncome": 40000,
  "contributed": 20000, "poolBalance": 100000
}' | python -m json.tool
```

```json
{
  "score": 0.28,
  "band": "LOW",
  "model": "randomforest+chama",
  "model_probability": 0.19,
  "chama_risk": 0.41,
  "model_weight": 0.6,
  "features": { "loan_amount": 15000.0, "term": 6.0, "income": 40000.0, "dtir1": 6.25, "...": 0 }
}
```

## The contribution endpoint

`POST /predict/contribution` fits a small **ridge-regularised** linear trend to
the supplied history and projects it forward. Ridge (rather than plain least
squares) keeps the slope sane when only two or three periods exist — the common
case for a young group. There is no pre-trained model here because the app has
no real chama ledger yet (see `../../ARCHITECTURE.md`).

It returns raw predicted **amounts** (numbers); the backend attaches the
calendar month labels, so ML-on and ML-off produce identical labels.

```bash
curl -s localhost:8000/predict/contribution -H 'content-type: application/json' -d '{
  "history": [{"label":"Jan","amount":1000},{"label":"Feb","amount":1100},{"label":"Mar","amount":1200}],
  "periods": 3
}'
# -> {"forecast":[1233.0,1266.0,1299.0],"summary":{"nextPeriod":1233.0,"trend":"rising","confidence":0.86,"model":"ridge-linear-trend"}}
```

## The anomaly endpoint

`POST /predict/anomaly` reproduces the `AnomalyDetector` from
`../notebooks/pamoja_network_anomalydetection.ipynb`: a rule engine calibrated
to the data's own percentiles, backed by an `IsolationForest`. If the notebook's
saved `anomaly_*.pkl` artefacts are in `../models/`, they load directly;
otherwise the detector is rebuilt from `../data/Loan_Default.csv` with the
notebook's exact settings (`random_state=42`, `contamination=0.03`,
`n_estimators=200`, `bootstrap=True`), which is deterministic.

This screens **loan applications** (its training domain). The live
contribution-anomaly check the app shows on the loans page stays in the backend
(`backend/src/services/anomaly.js`) as a fast statistical rule.

## Verify parity

```bash
cd ml
python service/self_test.py
```

Pure logic (feature mapping, contribution math) is checked everywhere; the loan
and anomaly checks run when scikit-learn and the models are available, and
`SKIP` cleanly otherwise.

## Files

```
service/
  main.py               FastAPI app + endpoints
  config.py             paths, blend weight, band thresholds, env overrides
  schemas.py            Pydantic v2 request/response models
  loan_model.py         loads the RandomForest; 5→10 mapping + blend
  contribution_model.py ridge linear-trend forecaster
  anomaly_model.py      AnomalyDetector (load saved, or rebuild from CSV)
  self_test.py          parity checks you can run locally
  requirements.txt      pinned deps (scikit-learn==1.5.1)
  .env.example          configuration template
```
