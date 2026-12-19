import express from "express";
import cors from "cors";
import { config, integrationStatus } from "./config.js";
import { startFineReminderJob } from "./services/fines.js";
import { startLoanAccrualJob } from "./services/loanAccrual.js";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";

// Route modules
import authRoutes from "./routes/auth.js";
import usersRoutes from "./routes/users.js";
import groupsRoutes from "./routes/groups.js";
import membershipsRoutes from "./routes/memberships.js";
import contributionsRoutes from "./routes/contributions.js";
import loansRoutes from "./routes/loans.js";
import eventsRoutes from "./routes/events.js";
import announcementsRoutes from "./routes/announcements.js";
import finesRoutes from "./routes/fines.js";
import emergencyRoutes from "./routes/emergency.js";
import dashboardRoutes from "./routes/dashboard.js";
import predictionsRoutes from "./routes/predictions.js";
import reportsRoutes from "./routes/reports.js";
import chatbotRoutes from "./routes/chatbot.js";
import mpesaRoutes from "./routes/mpesa.js";
import ussdRoutes from "./routes/ussd.js";
import publicRoutes from "./routes/public.js";
import merryGoRoundRoutes from "./routes/merryGoRound.js";
import savingsRoutes from "./routes/savings.js";

const app = express();

// The Next.js frontend proxies /api/* here; allow its origin(s) for CORS.
app.use(cors({ origin: config.clientOrigins, credentials: true }));

// JSON for the app + our M-Pesa callback; urlencoded for Africa's Talking USSD.
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

// Liveness / integration status probe.
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "pamoja-api",
    time: new Date().toISOString(),
    integrations: integrationStatus(),
  });
});

// Mount every feature router under /api (matches the frontend's `/api${path}`).
app.use("/api/auth", authRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/groups", groupsRoutes);
app.use("/api/memberships", membershipsRoutes);
app.use("/api/contributions", contributionsRoutes);
app.use("/api/loans", loansRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/announcements", announcementsRoutes);
app.use("/api/fines", finesRoutes);
app.use("/api/emergency", emergencyRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/predictions", predictionsRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/chatbot", chatbotRoutes);
app.use("/api/mpesa", mpesaRoutes);
app.use("/api/ussd", ussdRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/merry-go-round", merryGoRoundRoutes);
app.use("/api/savings", savingsRoutes);

// Unknown /api route -> JSON 404; all thrown errors -> JSON { message }.
app.use("/api", notFoundHandler);
app.use(errorHandler);

app.listen(config.port, () => {
  startFineReminderJob();
  startLoanAccrualJob();
  const s = integrationStatus();
  /* eslint-disable no-console */
  console.log("\n  🌿  PAMOJA NETWORK API");
  console.log(`  ─ listening   http://localhost:${config.port}`);
  console.log(`  ─ env         ${config.env}`);
  console.log(`  ─ CORS origin ${config.clientOrigins.join(", ")}`);
  console.log(`  ─ ML model    ${s.ml}`);
  console.log(`  ─ M-Pesa      ${s.mpesa}`);
  console.log(`  ─ SMS         ${s.sms}`);
  console.log("");
  /* eslint-enable no-console */
});

export default app;
