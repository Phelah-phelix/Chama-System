import { Router } from "express";
import { asyncHandler } from "../lib/http.js";

const router = Router();

// ---------------------------------------------------------------------------
// "Rafiki" — a lightweight, rule-based help assistant. It matches keywords in
// the user's question and answers from the perspective of their role (leader
// or member). No external LLM is required, so help always works offline; the
// frontend also keeps its own fallback if this endpoint is ever unreachable.
// ---------------------------------------------------------------------------

const FAQ = [
  {
    k: ["create", "start a group", "new group", "set up"],
    LEADER:
      "Open the Create Group card, give your chama a name and purpose, set the contribution amount and cycle (weekly, bi-weekly or monthly), then generate a 6-character join token. Share that token so members can request to join — you'll approve them under View Group.",
    MEMBER:
      "Groups are created by a leader. If you have a group token, open your dashboard and enter the 6-character token to request to join; the leader then approves you.",
  },
  {
    k: ["token", "join", "enter the", "code"],
    LEADER:
      "Your group's 6-character token appears on the Create Group and View Group cards. You can regenerate it there any time you want a fresh one.",
    MEMBER:
      "Enter the 6-character group token on your member dashboard to request to join. Once the leader approves you, all the group tools unlock.",
  },
  {
    k: ["contribut", "pay", "mpesa", "m-pesa", "deposit", "save money", "savings"],
    LEADER:
      "Members contribute from their Contribution card via an M-Pesa STK push. You can see every contribution — including any the model flags as unusual — under Contributions and in Reports.",
    MEMBER:
      "Open the Contribution card and tap 'Make contribution'. An M-Pesa STK push is sent to your phone — enter your PIN to confirm and you'll get an SMS receipt. Your total savings update automatically.",
  },
  {
    k: ["loan", "borrow", "credit"],
    LEADER:
      "Loan requests appear on your Loans card with an AI risk score and band (low, medium or high). Review the score, then approve or decline — approved amounts are drawn from the group pool.",
    MEMBER:
      "Use the Loans card to request a loan: enter the amount, term and purpose. The system scores the default risk with AI, then your leader approves or declines it. Track the status on the same card.",
  },
  {
    k: ["anomaly", "anomalies", "fraud", "flag", "unusual", "suspicious"],
    a: "Every contribution is checked by an anomaly-detection model. Unusual amounts or timing are flagged for the leader and surface under Announcements as a flagged anomaly — so problems are caught before they cause disputes.",
  },
  {
    k: ["predict", "forecast", "trend", "graph", "future"],
    a: "The Contribution Prediction card forecasts where savings are heading, based on past contributions, using an AI model. Members can switch between their own forecast and the group's; leaders see the group forecast.",
  },
  {
    k: ["emergency", "urgent", "sos"],
    LEADER:
      "Raise an emergency from the Emergency card — it instantly alerts every active member by SMS. Useful for sudden meetings, bereavements or security alerts.",
    MEMBER:
      "For anything urgent, contact your leader — leaders can raise an emergency alert that reaches all members by SMS at once.",
  },
  {
    k: ["announce", "notice", "message the group", "broadcast"],
    a: "Announcements let you post notices to the group; every active member gets an SMS and sees them on the Announcements card. In this chama, any active member can post an announcement.",
  },
  {
    k: ["calendar", "event", "meeting", "venue", "schedule"],
    LEADER:
      "Add meetings on the Calendar card with a date and venue. Members can see them and receive reminders, and the next meeting shows on their dashboard.",
    MEMBER:
      "Check the Calendar card for upcoming meeting dates and venues set by your leader. Your next meeting also appears on your dashboard.",
  },
  {
    k: ["fine", "penalty", "late"],
    LEADER:
      "Issue a fine from the Fines card: choose the member, set an amount and a reason. You can also waive a fine there if it no longer applies.",
    MEMBER:
      "Fines are issued by your leader — for example, for a missed or late contribution. Any fine you owe shows on the group's records; ask your leader if you have a question about one.",
  },
  {
    k: ["report", "statement", "pdf", "print"],
    LEADER:
      "The Reports card is a full financial statement: total contributions, loans disbursed, fines, the net pot balance, a monthly chart, the merry-go-round order and a per-member breakdown. You can print it or save it as a PDF.",
    MEMBER:
      "Your leader can share the group's Reports — a transparent statement of contributions, loans, fines and the pot balance that everyone can see.",
  },
  {
    k: ["approve", "pending", "waiting", "accept member", "new member"],
    LEADER:
      "New members join with a 'pending' status. Open the View Group card to see who's waiting and approve or reject each request — approved members can then contribute and take part.",
    MEMBER:
      "After you enter the group token your request stays 'pending' until the leader approves it. Once approved, all the group tools unlock for you.",
  },
  {
    k: ["setting", "password", "profile", "account", "notification", "email", "phone"],
    a: "Open Settings to update your name, email, phone and monthly income, change your password, or set your notification preferences.",
  },
  {
    k: ["what is pamoja", "about pamoja", "how does pamoja", "what can you", "what do you do"],
    a: "Pamoja is a digital home for your chama: M-Pesa contributions, AI loan scoring, anomaly alerts, savings forecasts, announcements, a shared calendar and clear reports. Ask me about any of those!",
  },
];

const GREETING = /\b(hello|hi|hey|habari|jambo|mambo|niaje|sasa|karibu)\b/;
const FALLBACK =
  "I can help with groups, contributions, loans, anomalies, predictions, announcements, fines, reports and the calendar. Try asking about one of those, or reach your group leader for group-specific questions.";

function answerFor(message, role) {
  const text = String(message || "").toLowerCase().trim();
  if (!text) return FALLBACK;

  const hit = FAQ.find((f) => f.k.some((w) => text.includes(w)));
  if (hit) return hit[role] || hit.a || FALLBACK;

  // Only treat it as a greeting if nothing more specific matched.
  if (GREETING.test(text)) {
    return "Habari! I'm Rafiki, your Pamoja helper. Ask me about contributions, loans, anomalies, predictions, announcements, the calendar and more.";
  }
  return FALLBACK;
}

// POST /api/chatbot  { message, role } -> { reply }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const role = String(req.body?.role || "MEMBER").toUpperCase() === "LEADER" ? "LEADER" : "MEMBER";
    const reply = answerFor(req.body?.message, role);
    res.json({ reply });
  })
);

export default router;
