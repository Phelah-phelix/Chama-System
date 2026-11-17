import { config } from "../config.js";

// ---------------------------------------------------------------------------
// Africa's Talking SMS. Real sends when AT_API_KEY is set; otherwise a
// simulator that logs the message and reports how many recipients it "reached".
// ---------------------------------------------------------------------------

/**
 * Send an SMS to one or more recipients (2547XXXXXXXX form).
 * Returns { simulated, sent, recipients }.
 */
export async function sendSms(to, message) {
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (recipients.length === 0) return { simulated: !config.at.enabled, sent: 0, recipients: [] };

  if (!config.at.enabled) {
    console.log(`[sms:sim] -> ${recipients.join(", ")}\n           "${message}"`);
    return { simulated: true, sent: recipients.length, recipients };
  }

  const params = new URLSearchParams();
  params.set("username", config.at.username);
  params.set("to", recipients.join(","));
  params.set("message", message);
  if (config.at.from) params.set("from", config.at.from);

  const res = await fetch(`${config.at.baseUrl}/version1/messaging`, {
    method: "POST",
    headers: {
      apiKey: config.at.apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.errorMessage || `SMS send failed (${res.status})`);

  const sent = data?.SMSMessageData?.Recipients?.length || recipients.length;
  return { simulated: false, sent, recipients, raw: data };
}

// Fire-and-forget helper: never let a failed SMS break the main request.
export async function notify(to, message) {
  try {
    return await sendSms(to, message);
  } catch (e) {
    console.warn("[sms] notify failed:", e.message);
    return { simulated: !config.at.enabled, sent: 0, recipients: [], error: e.message };
  }
}
