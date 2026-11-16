# Pamoja Network — Architecture Notes

## Service responsibilities

- **frontend (Next.js, port 3000):** presentation only. Talks to the backend over REST,
  stores the JWT in memory + localStorage, and renders the leader/member dashboards.
- **backend (Express + Prisma, port 4000):** the system of record. Owns the SQLite database,
  authentication, business rules (contribution posting, loan approval, fines, merry-go-round
  order), and every external integration (M-Pesa, Africa's Talking SMS + USSD).
- **ml (FastAPI, port 8000):** stateless inference. Loads the `.pkl` files produced by the
  notebooks and answers prediction/anomaly requests. The backend is its only caller.

## Data flow: a member makes a contribution

1. Member taps "Make contribution" → frontend POSTs to `/api/contributions`.
2. Backend records a PENDING contribution and triggers an **M-Pesa STK push** (Daraja).
3. Safaricom calls the backend callback → contribution marked PAID.
4. Backend asks the **ML anomaly service** whether the amount/timing is unusual; if so it
   stores an `Anomaly` and flags it for the leader.
5. Backend sends the member an **SMS receipt** via Africa's Talking.

## ML models

| Model                    | Type                 | Trained on                      |
|--------------------------|----------------------|---------------------------------|
| Loan-default prediction  | RandomForestClassifier | `ml/data/Loan_Default.csv`      |
| Contribution forecasting | GradientBoosting/Ridge | synthetic chama history         |
| Anomaly detection        | IsolationForest       | synthetic contribution stream   |

Only the loan model uses the supplied real dataset. Contribution history and the anomaly
stream are synthesised (documented in the notebooks) because no real chama ledger exists yet;
the same code path works once real data is collected.
