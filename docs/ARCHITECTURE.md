# Pamoja Network — Architecture Notes

## Service responsibilities

- **frontend (Next.js, port 3000):** presentation only. Talks to the backend over REST,
  stores the JWT in memory + localStorage, and renders the leader/member dashboards.
- **backend (Express + Prisma, port 4000):** the system of record. Owns the PostgreSQL database,
  authentication, business rules (categorized contributions, loan repayment, fines, and
  merry-go-round order), and every external integration (M-Pesa, Africa's Talking SMS + USSD).
- **ml (FastAPI, port 8000):** stateless inference. Loads the `.pkl` files produced by the
  notebooks and answers prediction/anomaly requests. The backend is its only caller.

## Data flow: a member makes a contribution

1. Member selects chama contribution, savings, or merry-go-round → frontend POSTs the
   selected category to `/api/contributions`.
2. Backend records a PENDING contribution and triggers an **M-Pesa STK push** (Daraja).
3. Safaricom calls the backend callback → contribution marked PAID and the member receives
   a category-specific receipt.
4. Backend asks the **ML anomaly service** whether the amount/timing is unusual; if so it
   stores an `Anomaly` and flags it for the leader.
5. Approved loan repayments and fine payments use their own M-Pesa records and are included
   in the corresponding group reports.

## Merry-go-round

The group leader selects active members and starts a round. The backend securely shuffles the
selected memberships, saves a fixed position for each participant, and exposes the order to
active group members. Starting a subsequent round archives the previous assignments; reports
keep each round's contribution records and member positions.

## ML models

| Model                    | Type                 | Trained on                      |
|--------------------------|----------------------|---------------------------------|
| Loan-default prediction  | RandomForestClassifier | `ml/data/Loan_Default.csv`      |
| Contribution forecasting | GradientBoosting/Ridge | synthetic chama history         |
| Anomaly detection        | IsolationForest       | synthetic contribution stream   |

Only the loan model uses the supplied real dataset. Contribution history and the anomaly
stream are synthesised (documented in the notebooks) because no real chama ledger exists yet;
the same code path works once real data is collected.
