# Deployment: Vercel, Render, and Neon

Deploy the database first, then the ML service and API, and finally the frontend.
The frontend sends `/api/*` requests through a Next.js rewrite to the backend.

## 1. Neon database

1. Create a Neon project and database.
2. Copy the PostgreSQL connection string from Neon. Use the pooled connection
   string for `DATABASE_URL`; keep its `sslmode=require` parameter. Do not commit
   this URL.
3. Keep the unpooled/direct connection string available for running Prisma
  migrations. The current Prisma schema reads `DATABASE_URL` for migrations
  too, so use the direct URL for the migration command if Neon pooling causes
  a connection error.

The Prisma schema uses PostgreSQL. Once the backend is deployed and its
`DATABASE_URL` is set, run `npx prisma migrate deploy` from the backend
directory (or the backend service's Render Shell). Do not run `npm run seed`
against a database with real data; the seed script resets app records.

## 2. ML service on Render

Create a **Web Service** from the repository:

- Root Directory: `ml`
- Runtime: Python
- Build Command: `pip install -r service/requirements.txt`
- Start Command: `uvicorn service.main:app --host 0.0.0.0 --port $PORT`
- Python version: set Render's `PYTHON_VERSION` to a supported Python 3.12
  patch release; the pinned scikit-learn model artifacts need a compatible
  runtime.

The service reads the model files under `ml/models` and anomaly training data
under `ml/data`. Confirm the deploy with `https://<ml-service>.onrender.com/health`.

## 3. Backend on Render

Create another **Web Service** from the same repository:

- Root Directory: `backend`
- Runtime: Node
- Build Command: `npm ci --include=dev && npx prisma generate`
- Start Command: `npm start`

Set these environment variables in Render:

- `NODE_ENV`: `production`
- `DATABASE_URL`: Neon PostgreSQL connection string
- `JWT_SECRET`: a newly generated, long random secret
- `CLIENT_ORIGIN`: your exact Vercel production origin, for example
  `https://pamoja-network.vercel.app` (no trailing slash)
- `ML_SERVICE_URL`: the ML service's internal Render URL when both services
  are in the same Render region; otherwise use its public `https://` URL
- `MPESA_CALLBACK_URL`: `https://<backend-service>.onrender.com/api/mpesa/callback`
  when configuring Daraja callbacks

Add integration credentials only when you are ready to enable M-Pesa or
Africa's Talking. Until then, the app uses its built-in simulators.

After the backend is live, run `npx prisma migrate deploy` in its Render Shell
from the service root. If the pooled URL fails for migrations, temporarily set
`DATABASE_URL` in the Shell command to the Neon direct URL. Check
`https://<backend-service>.onrender.com/api/health`.

## 4. Frontend on Vercel

Import the same Git repository into Vercel and set **Root Directory** to
`frontend`. Vercel should detect Next.js automatically. Set this environment
variable for Production (and Preview too, if previews should use the API):

- `BACKEND_URL`: the backend's public Render origin, for example
  `https://<backend-service>.onrender.com` (no trailing slash or path). The
  browser always calls the same-origin `/api/*` path; the Next.js rewrite
  forwards it to this backend. Production builds fail if `BACKEND_URL` is
  missing, so a missing setting cannot silently send API calls to Vercel and
  return 404s. Do not use `NEXT_PUBLIC_API_URL`.

Set the backend's `CLIENT_ORIGIN` on Render to the exact Vercel origin, such as
`https://pamoja-network-eosin.vercel.app`. Redeploy the frontend after changing
`BACKEND_URL`; redeploy the backend after changing its own environment
variables.

## Important production notes

- Render free web services can sleep when idle; the first request after idle
  may take a while. Choose an always-on instance for payment callbacks or
  background reminders that must run continuously.
- The backend runs reminder/accrual jobs in-process. Run only one backend
  instance unless those jobs are moved to a single worker, to avoid duplicate
  processing.
- Use HTTPS production callback URLs for payment providers, and never put
  database credentials, signing secrets, or provider keys in frontend
  variables or source control.