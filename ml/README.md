# Pamoja Network — Machine Learning

This folder holds the ML layer of Pamoja Network: the trained models, the
notebooks that produced them, and a FastAPI service that serves them to the
backend.

```
ml/
  notebooks/   the training notebooks (loan default, anomaly detection)
  models/      the trained artefacts the notebooks export (*.pkl)
  data/        Loan_Default.csv (the training dataset)
  service/     FastAPI inference service the backend calls  ← see service/README.md
```

## The three models

**1. Loan default risk** — a `RandomForestClassifier` trained in
`notebooks/pamoja_network_loanprediction.ipynb` on the public *Loan Default*
dataset. Exports `loan_default_model.pkl`, `scaler.pkl` and
`feature_names.pkl`. Served at `POST /predict/loan`.

**2. Anomaly detection** — an `IsolationForest` plus a percentile-calibrated
rule engine (`AnomalyDetector`), trained in
`notebooks/pamoja_network_anomalydetection.ipynb`. Screens loan applications
for unusual patterns. Served at `POST /predict/anomaly`.

**3. Contribution forecasting** — there is no separately trained model for this;
the service fits a small ridge linear trend per request. This matches the
project's current state (no real chama contribution ledger to train on yet).
Served at `POST /predict/contribution`.

`notebooks/pamoja_ai_training.ipynb` is the combined notebook (loan + anomaly)
kept for reference; the two split notebooks are the canonical, per-model
versions.

## Workflow

The models here were trained in Jupyter and exported to `models/`. To reproduce
or retrain:

```bash
cd ml
python -m venv .venv && source .venv/bin/activate
pip install -r service/requirements.txt        # includes scikit-learn==1.5.1
jupyter notebook notebooks/                     # run a notebook end-to-end
```

Each notebook's final cell saves its `.pkl` artefacts into `models/`. The
service picks them up automatically on next start.

> **Keep the scikit-learn version aligned.** The pickles were saved with
> scikit-learn **1.5.1** (pinned in `service/requirements.txt`). Loading them
> under a different build can warn or fail — retrain and re-pickle if you
> upgrade sklearn.

## Serving the models

See **[`service/README.md`](service/README.md)** for full details. Quick start:

```bash
cd ml
uvicorn service.main:app --host 0.0.0.0 --port 8000
```

Then set `ML_SERVICE_URL=http://localhost:8000` in `backend/.env`. Without the
service running, the backend uses a transparent heuristic fallback, so the app
still works — it just won't use the trained model.

## Verify

```bash
cd ml
python service/self_test.py
```

## Note on the loan model's domain

The loan model is trained on a US-style **mortgage** dataset, whose amounts and
incomes are far larger than a Kenyan chama micro-loan. Rather than pretend the
raw probability transfers cleanly, the service **blends** the model's output
with a chama-scale affordability score and returns both components. See
`service/README.md` → *"why it blends"* for the full rationale and how to tune
or disable the blend (`PAMOJA_MODEL_WEIGHT`).
