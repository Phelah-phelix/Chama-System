# Pamoja Network — Backend API

The REST API for **Pamoja Network**, a chama (savings group) management platform:
member onboarding, M-Pesa contributions, AI loan risk scoring, anomaly detection,
savings forecasts, announcements, a shared calendar, fines, emergencies and reports.

Built to run end-to-end on your machine today. Real Safaricom Daraja (M-Pesa) and
Africa's Talking (SMS + USSD) calls fire when you supply sandbox credentials;
without them, transparent simulators keep every flow working.

---

## Tech stack

- **Node.js + Express** (ES modules) — REST API on port `4000`
- **Prisma ORM + PostgreSQL** — Neon-hosted database configured by `DATABASE_URL`
- **JWT auth** (`jsonwebtoken`) + **bcryptjs** password hashing
- **Safaricom Daraja** STK Push + callback (M-Pesa)
- **Africa's Talking** SMS and USSD
- Pluggable **ML service** client (FastAPI) with a built-in heuristic fallback

> Requires **Node 18+** (developed on Node 22). No global installs needed.

---

## Quick start

```bash
cd backend

# 1. Install dependencies
npm install

# 2. Create your environment file and set a JWT secret
cp .env.example .env
#   → open .env and change JWT_SECRET to a long random string

# 3. Set DATABASE_URL in .env to your Neon PostgreSQL connection string
#    then create the schema
npx prisma generate
npx prisma migrate deploy
# For a brand-new empty database only, load demo data with: npm run seed

# 4. Start the API (auto-reloads on change)
npm run dev
```

The API is now at **http://localhost:4000**. Health check:

```bash
curl http://localhost:4000/api/health
```

The Next.js frontend proxies `/api/*` to this server, so start the frontend
(`cd ../frontend && npm run dev`) and everything is wired up.

### Demo login

The seed creates a leader and members (all share the password **`password123`**):

| Name             | Role   | Notes                          |
|------------------|--------|--------------------------------|
| `Amina Wanjiru`  | Leader | Leads two groups               |
| `Brian Otieno`   | Member | Has an approved loan           |
| `Christine Njeri`| Member |                                |
| `David Kamau`    | Member | Pending loan + a flagged payment |
| `Esther Achieng` | Member | Awaiting approval (pending)    |

Group join tokens: **`UMOJA7`** (monthly) and **`BIZ777`** (weekly).

---

## Environment variables

Copy `.env.example` → `.env`. Everything has a safe default except `JWT_SECRET`,
which you should change.

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | API port | `4000` |
| `CLIENT_ORIGIN` | Allowed CORS origin(s), comma-separated | `http://localhost:3000` |
| `JWT_SECRET` | **Change this** — signs auth tokens | dev placeholder |
| `JWT_EXPIRES_IN` | Token lifetime | `7d` |
| `DATABASE_URL` | PostgreSQL connection string (Neon supported) | set in `.env` |
| `ML_SERVICE_URL` | FastAPI ML service; empty = heuristic fallback | *(unset)* |
| `MPESA_ENV` | `sandbox` or `production` | `sandbox` |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` | Daraja app credentials | *(blank)* |
| `MPESA_SHORTCODE` | Business shortcode / Paybill | `174379` (sandbox) |
| `MPESA_PASSKEY` | Lipa na M-Pesa passkey | *(blank)* |
| `MPESA_CALLBACK_URL` | Public Daraja callback URL | `https://better-ravens-call.loca.lt/api/mpesa/callback` |
| `AT_USERNAME` | Africa's Talking username | `sandbox` |
| `AT_API_KEY` | Africa's Talking API key | *(blank)* |
| `AT_FROM` | SMS sender ID | `PAMOJA` |

### Integration modes

Each integration is **live** when its credentials are present, otherwise it runs a
**simulator** so the app still works. The startup banner prints the active mode:

- **M-Pesa** — live when `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` and
  `MPESA_PASSKEY` are set. In simulator mode a contribution is marked `PAID`
  immediately; with real Daraja it stays `PENDING` until the callback confirms it.
  For real callbacks, set `MPESA_CALLBACK_URL` to the public endpoint at
  `https://better-ravens-call.loca.lt/api/mpesa/callback`.
- **SMS / USSD** — live when `AT_API_KEY` is set; otherwise messages are logged.
- **ML scoring / forecasts** — calls `ML_SERVICE_URL` when set; otherwise a
  deterministic heuristic runs, so loans are still scored and savings forecast.

### Loan qualification and anomaly screening

Loan applications require an active membership, paid contributions, a request
no larger than three times the member's paid contributions, an amount within
the group's available pool, and no other pending application. Requests with a
predicted default-risk score of 0.67 or higher are recorded as `REJECTED`
automatically; lower-risk eligible applications remain `PENDING` for the group
leader's decision.

When `ML_SERVICE_URL` is configured, the backend also calls
`POST /predict/anomaly` and stores any alert with the application for the
anomaly feed. This alert is informational and does not itself reject a loan:
the Isolation Forest was trained on mortgage applications and is not calibrated
as a chama-loan eligibility rule. Without the ML service, the eligibility
checks and default-risk heuristic still run, but ML anomaly screening is skipped.

### Payment areas and repayments

Contribution payments are recorded separately as `CHAMA`, `SAVINGS`, or
`MERRY_GO_ROUND`; the chosen area is also sent in the M-Pesa STK prompt. Fine
payments continue to use the fine-specific flow. Members can make partial
repayments against approved loans, limited to the remaining balance. Confirmed
M-Pesa callbacks are stored as loan payment records and included in balances
and reports. Apply the latest Prisma migrations before starting the API.

Group leaders can start a merry-go-round round by selecting active members.
The backend randomly assigns and stores a fixed number for each participant;
active group members can view the current order after logging in.

### Neon and existing local data

Prisma now targets PostgreSQL. The checked-in migration creates the schema in a
new Neon database. Existing records in `prisma/dev.db` are not copied or deleted
by this provider switch; they remain in the local SQLite file. Export/import
those records separately if they need to be moved to Neon. Keep the Neon URL in
the ignored `.env` file only.

To copy an existing local SQLite database into Neon, preview the merge first:

```bash
node scripts/migrate-sqlite-to-neon.js --dry-run
node scripts/migrate-sqlite-to-neon.js
```

The importer preserves foreign keys, remaps colliding IDs, and updates an
existing row only when its unique identity (username, group token, or membership
pair) matches the local row. It leaves `prisma/dev.db` untouched. Do not rerun
`npm run seed` or `npm run setup` against a populated database: the demo seed
deletes and recreates all app records.

---

## npm scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start with auto-reload (`node --watch`) |
| `npm start` | Start (production) |
| `npm run setup` | `prisma generate` + `migrate deploy` + `seed` |
| `npm run prisma:migrate` | Create/apply the initial dev migration |
| `npm run seed` | Load demo data (wipes and rebuilds) |
| `npm run check` | Syntax-check every source file (`node --check`) |

---

## API overview

All routes are mounted under `/api`. Protected routes need
`Authorization: Bearer <token>`; errors return `{ "message": "..." }`.

**Auth & profile**
- `POST /api/auth/register` · `POST /api/auth/login` · `GET /api/auth/me`
- `PUT /api/users/me` · `PUT /api/users/me/password` · `PUT /api/users/me/preferences`

**Groups & membership**
- `GET /api/groups/mine` · `POST /api/groups`
- `GET /api/groups/by-token/:token` · `GET /api/groups/:id/members`
- `POST /api/groups/:id/token/regenerate`
- `POST /api/memberships/join` · `POST /api/memberships/:id/approve` · `POST /api/memberships/:id/reject`

**Contributions & loans**
- `GET /api/contributions` · `GET /api/contributions/mine` · `POST /api/contributions`
- `POST /api/contributions/cash` — group leader records cash already received from an active member; the paid contribution is reported with method `CASH`.
- `GET /api/savings/targets` · `POST /api/savings/targets/member` — group leaders list active targets or create one for an active member.
- `PUT /api/groups/:id/loan-terms` — update the group's borrower terms and conditions.
- `GET /api/loans` · `POST /api/loans` · `POST /api/loans/:id/approve` · `POST /api/loans/:id/reject`
- `POST /api/loans/:id/pay/cash` — group leader records a cash repayment already received for an approved member loan.

**Group life**
- `GET|POST /api/events`
- `GET|POST /api/announcements` · `PUT /api/announcements/:id`
- `GET|POST /api/fines` · `POST /api/fines/:id/waive`
- `POST /api/fines/:id/pay/cash` — group leader records cash already received for an unpaid fine.
- `GET|POST /api/emergency`

**Insights**
- `GET /api/dashboard/leader` · `GET /api/dashboard/member`
- `GET /api/reports/summary`
- `GET /api/predictions/contribution`
- `POST /api/chatbot`

**Integration callbacks (public)**
- `POST /api/mpesa/callback` — Daraja STK result
- `POST /api/ussd` — Africa's Talking USSD menu

---

## Project structure

```
backend/
├── prisma/
│   ├── schema.prisma      # PostgreSQL data model (String statuses, Int ids)
│   └── seed.js            # demo data (leader, members, groups, history)
├── src/
│   ├── config.js          # env + integration status
│   ├── db.js              # Prisma client singleton
│   ├── server.js          # Express app: CORS, routers, error handling
│   ├── lib/               # auth, validation, finance, guards, http, format
│   ├── middleware/        # authRequired, roleRequired, errorHandler
│   ├── routes/            # one file per resource
│   └── services/          # mpesa, sms, ml, anomaly (real + simulator)
├── .env.example
└── package.json
```

### Design notes

- Status/role/method fields are `String` with a fixed set of allowed values
  validated in the route layer. All ids are auto-increment
  integers to match the frontend (which coerces with `Number(...)`).
- **Pool balance** = paid contributions + paid fines − approved loans.
- **Anomaly rule**: a contribution ≥ 3× the group's baseline is flagged for review.
- The M-Pesa callback and USSD endpoints are intentionally unauthenticated (they
  are called by Safaricom / Africa's Talking) and always return the acknowledgement
  shape those providers expect.
