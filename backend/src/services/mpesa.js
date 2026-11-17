import { config } from "../config.js";

// ---------------------------------------------------------------------------
// M-Pesa (Safaricom Daraja) — STK Push "Lipa na M-Pesa Online".
// Real sandbox/production calls when credentials are present; otherwise a
// simulator that returns a fake CheckoutRequestID so the flow works end to end.
// ---------------------------------------------------------------------------

let cachedToken = null;
let tokenExpiry = 0;

// Daraja timestamp: YYYYMMDDHHmmss in local (server) time.
function timestamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  );
}

async function getAccessToken() {
  const now = Date.now();
  if (cachedToken && now < tokenExpiry) return cachedToken;

  const creds = Buffer.from(`${config.mpesa.consumerKey}:${config.mpesa.consumerSecret}`).toString("base64");
  const res = await fetch(
    `${config.mpesa.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${creds}` } }
  );
  if (!res.ok) throw new Error(`Daraja OAuth failed (${res.status})`);
  const data = await res.json();
  cachedToken = data.access_token;
  // Tokens last ~3600s; refresh a little early.
  tokenExpiry = now + (Number(data.expires_in || 3600) - 60) * 1000;
  return cachedToken;
}

/**
 * Initiate an STK push. Returns { simulated, checkoutId, merchantRequestId, raw }.
 * In simulator mode the payment is considered instantly successful by the caller.
 */
export async function stkPush({ phone, amount, accountRef = "PAMOJA", description = "Chama contribution" }) {
  if (!config.mpesa.enabled) {
    const checkoutId = `SIM-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
    console.log(`[mpesa:sim] STK push KES ${amount} to ${phone} (ref ${accountRef}) -> ${checkoutId}`);
    return { simulated: true, checkoutId, merchantRequestId: checkoutId, raw: null };
  }

  const token = await getAccessToken();
  const ts = timestamp();
  const password = Buffer.from(`${config.mpesa.shortcode}${config.mpesa.passkey}${ts}`).toString("base64");

  const payload = {
    BusinessShortCode: config.mpesa.shortcode,
    Password: password,
    Timestamp: ts,
    TransactionType: "CustomerPayBillOnline",
    Amount: Math.max(1, Math.round(amount)),
    PartyA: phone,
    PartyB: config.mpesa.shortcode,
    PhoneNumber: phone,
    CallBackURL: config.mpesa.callbackUrl,
    AccountReference: accountRef.slice(0, 12),
    TransactionDesc: description.slice(0, 20),
  };

  const res = await fetch(`${config.mpesa.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.errorCode) {
    throw new Error(data.errorMessage || data.ResponseDescription || "M-Pesa request failed.");
  }
  return {
    simulated: false,
    checkoutId: data.CheckoutRequestID,
    merchantRequestId: data.MerchantRequestID,
    raw: data,
  };
}

/**
 * Parse a Daraja STK callback body into a simple result.
 * Shape: Body.stkCallback { ResultCode, CheckoutRequestID, CallbackMetadata }.
 */
export function parseCallback(body) {
  const cb = body?.Body?.stkCallback;
  if (!cb) return null;
  const items = cb.CallbackMetadata?.Item || [];
  const get = (name) => items.find((i) => i.Name === name)?.Value;
  return {
    checkoutId: cb.CheckoutRequestID,
    success: cb.ResultCode === 0,
    resultDesc: cb.ResultDesc,
    receipt: get("MpesaReceiptNumber") || null,
    amount: get("Amount") || null,
    phone: get("PhoneNumber") || null,
  };
}
