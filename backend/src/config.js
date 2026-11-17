import dotenv from "dotenv";
dotenv.config();

const bool = (v, d = false) =>
  v === undefined ? d : ["1", "true", "yes", "on"].includes(String(v).toLowerCase());

const num = (v, d) => (v === undefined || v === "" ? d : Number(v));

// Split a comma-separated origins list into an array (for CORS).
const origins = (process.env.CLIENT_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const config = {
  env: process.env.NODE_ENV || "development",
  port: num(process.env.PORT, 4000),
  clientOrigins: origins,

  jwt: {
    secret: process.env.JWT_SECRET || "dev-insecure-secret-change-me",
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  },

  ml: {
    // When empty, routes use the built-in heuristic fallback.
    url: (process.env.ML_SERVICE_URL || "").replace(/\/$/, ""),
    get enabled() {
      return Boolean(this.url);
    },
  },

  mpesa: {
    env: process.env.MPESA_ENV || "sandbox",
    consumerKey: process.env.MPESA_CONSUMER_KEY || "",
    consumerSecret: process.env.MPESA_CONSUMER_SECRET || "",
    shortcode: process.env.MPESA_SHORTCODE || "174379",
    passkey: process.env.MPESA_PASSKEY || "",
    callbackUrl: process.env.MPESA_CALLBACK_URL || "https://better-ravens-call.loca.lt/api/mpesa/callback",
    get enabled() {
      return Boolean(this.consumerKey && this.consumerSecret && this.passkey);
    },
    get baseUrl() {
      return this.env === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";
    },
  },

  at: {
    username: process.env.AT_USERNAME || "sandbox",
    apiKey: process.env.AT_API_KEY || "",
    from: process.env.AT_FROM || "PAMOJA",
    get enabled() {
      return Boolean(this.apiKey);
    },
    get baseUrl() {
      // Africa's Talking uses a dedicated sandbox host for the "sandbox" app.
      return this.username === "sandbox"
        ? "https://api.sandbox.africastalking.com"
        : "https://api.africastalking.com";
    },
  },
};

// A single startup banner so it's obvious which integrations are live.
export function integrationStatus() {
  return {
    ml: config.ml.enabled ? `live (${config.ml.url})` : "heuristic fallback",
    mpesa: config.mpesa.enabled ? `live (${config.mpesa.env})` : "simulator",
    sms: config.at.enabled ? `live (${config.at.username})` : "simulator",
  };
}
