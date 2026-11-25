# PAMOJA NETWORK

**A Digital Chama Management System with AI-Powered Financial Insights for Rural Kenya.**

> _"Tukiweka pamoja, tunakua pamoja"_ — When we save together, we grow together.

Pamoja Network digitizes the informal savings groups (*chamas*) that millions of rural
Kenyans rely on. It replaces error-prone paper ledgers with a transparent, trusted platform
for tracking contributions and loans, and layers on machine learning for **loan-default
prediction**, **contribution forecasting**, and **anomaly detection** — while staying
reachable from basic phones through **USSD** and **SMS**.

This repository is the final-year project of **Ochieng Phelix Omondi (C026-01-2219/2023)**,
BSc Computer Science, Dedan Kimathi University of Technology.

---

## Architecture

Three cooperating services plus a training pipeline:

```
                 ┌──────────────────────────┐
                 │      frontend (Next.js)   │   Web dashboard (leaders + members)
                 │      http://localhost:3000│
                 └────────────┬─────────────┘
                              │ REST (JWT)
                 ┌────────────▼─────────────┐
    USSD / SMS    │   backend (Node/Express) │   Auth, groups, contributions, loans,
  ┌──────────────►     + Prisma + Neon      │   M-Pesa (Daraja), Africa's Talking
  │  Africa's    │      http://localhost:4000│
  │  Talking     └────────────┬─────────────┘
  │                           │ HTTP
  │              ┌────────────▼─────────────┐
  │              │  ml (FastAPI inference)  │   Serves trained scikit-learn models
  │              │      http://localhost:8000│
  │              └────────────┬─────────────┘
  │                           │ loads .pkl
  │              ┌────────────▼─────────────┐
  └──────────────┤   Jupyter notebooks      │   Train loan / contribution / anomaly
                 │   ml/notebooks/*.ipynb   │   models  →  ml/models/*.pkl
                 └──────────────────────────┘
```

Why a separate Python ML service? The models are trained in scikit-learn (Python). Rather
than reimplement inference in Node, the Express backend calls a small FastAPI service that
loads the exported `.pkl` artifacts. This keeps one language for all ML work and lets the
notebook, training script, and live API share the exact same model files.

## Folder layout

| Folder      | What lives here                                                        |
|-------------|------------------------------------------------------------------------|
| `frontend/` | Next.js (App Router) web app — landing page + leader & member dashboards |
| `ml/`       | Jupyter notebooks, `train.py`, and the FastAPI inference service         |
| `backend/`  | Express + Prisma API, M-Pesa Daraja, Africa's Talking SMS/USSD           |
| `docs/`     | Supporting docs                                                         |

## Quick start

Open three terminals (order matters the first time so the ML models exist before the API calls them).

### 1. Machine learning — train the models, then serve them

```bash
cd ml
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python train.py                     # trains all 3 models → ml/models/*.pkl (+ metrics)
uvicorn service.main:app --reload --port 8000
```

Open the auto-docs at http://localhost:8000/docs to explore the prediction endpoints.

### 2. Backend — API, database, integrations

```bash
cd backend
cp .env.example .env                # set Neon DATABASE_URL and integration keys
npm install
npx prisma generate
npx prisma migrate deploy           # create the schema in Neon
npm run seed                        # optional, only for a fresh/empty database
npm run dev                         # http://localhost:4000
```

`npm run seed` deletes and rebuilds app records; do not run it against a database
that already contains user data.

### 3. Frontend — the web app

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev                         # http://localhost:3000
```

Visit **http://localhost:3000**, register (or use the seeded accounts below), and you land
on the leader or member dashboard depending on the role you chose.

### Install on a phone

The frontend is installable as a PWA when served over HTTPS. Deploy it to an HTTPS host, then
open its URL on your phone. On Android, choose **Install app** or **Add to Home screen** in the
browser menu. On iPhone, open the URL in Safari, tap **Share**, then **Add to Home Screen**.

For local phone testing, run the frontend with `npm run build` and
`npm run start -- --hostname 0.0.0.0`, then expose port 3000 through an HTTPS tunnel. A plain
`http://<computer-ip>:3000` address can load the site but browsers block PWA installation and
offline support there. The service worker caches static app assets and an offline screen only;
account data and API requests still require a connection.

### Seeded demo accounts

| Role   | Name         | Password      | Notes                                  |
|--------|--------------|---------------|----------------------------------------|
| Leader | `Mama Atieno`| `pamoja123`   | Owns the demo group "Homa Bay Women"   |
| Member | `Achieng`    | `pamoja123`   | Group token is printed by `npm run seed` |

## Features

**Leader dashboard** — Create Group (generate token, purpose, name, initiate contribution),
View Group (approve/reject members, view contributions), Savings, Loans (review and repay
approved loans), Calendar, Announcements, Contribution Prediction, Emergency, Chatbot help,
Fines, a combined payment hub, randomized merry-go-round setup, and separate financial reports.

**Member dashboard** — token-gated entry, then View Group, Chama Contributions, Savings,
Fines (view/pay via M-Pesa), Announcements, Calendar, Contribution Prediction, Loans
(view/request/repay via M-Pesa), merry-go-round number and contribution, a combined payment
hub, separate group reports, Chatbot help, and Settings.

**Cross-cutting (mandatory chama features added):** password hashing + JWT, role-based access,
fines for late contributions, per-member and per-group financial statements, SMS notifications,
USSD access for basic phones, categorized M-Pesa STK push payments, loan repayment tracking,
leader-selected randomized merry-go-round order, and separate reports for chama contributions,
savings, fines, loans, and merry-go-round contributions.

## Security note

`.env` files hold secrets (M-Pesa consumer key/secret, Africa's Talking API key, JWT secret)
and are git-ignored. Never commit real credentials. The provided `.env.example` files document
every variable with safe placeholder values.
# pamoja-network-final
# Pamoja-Network-Final
# Pamoja-Network-Final
# Chama-System
# Chama-System
# Chama-System
# Chama-System
# pamoja-network-final
# pamoja-network-final
# pamoja-network-final
# pamoja-network-final
