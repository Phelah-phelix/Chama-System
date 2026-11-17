import { prisma } from "../db.js";
import { notify } from "./sms.js";

const DAY_MS = 24 * 60 * 60 * 1000;
let reminderTimer = null;
let reminderRunActive = false;

export function accruedFineState(fine, now = new Date()) {
  if (
    fine.status !== "UNPAID" ||
    fine.accrualStoppedAt ||
    fine.mpesaCheckoutId ||
    fine.dailyIncrease <= 0
  ) {
    return { amount: fine.amount, accruedDays: fine.accruedDays };
  }

  const elapsedMs = Math.max(
    0,
    new Date(now).getTime() - new Date(fine.createdAt).getTime() - fine.graceDays * DAY_MS
  );
  const accruedDays = Math.max(fine.accruedDays, Math.floor(elapsedMs / DAY_MS));
  return {
    amount: fine.baseAmount + accruedDays * fine.dailyIncrease,
    accruedDays,
  };
}

export async function refreshFineAmount(fine, now = new Date()) {
  const state = accruedFineState(fine, now);
  if (state.accruedDays === fine.accruedDays && state.amount === fine.amount) return fine;
  return prisma.fine.update({ where: { id: fine.id }, data: state });
}

function isToday(date, now) {
  if (!date) return false;
  return new Date(date).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10);
}

export async function sendFineReminders(now = new Date()) {
  if (reminderRunActive) return;
  reminderRunActive = true;
  try {
    const openFines = await prisma.fine.findMany({
      where: { status: "UNPAID" },
      include: { group: true, membership: { include: { user: true } } },
      orderBy: { createdAt: "asc" },
    });
    const reminders = new Map();

    for (const original of openFines) {
      const fine = await refreshFineAmount(original, now);
      const contact = fine.membership?.user?.contact;
      if (
        !fine.group.fineRemindersEnabled ||
        !contact ||
        fine.mpesaCheckoutId ||
        isToday(fine.lastReminderAt, now)
      ) continue;

      const key = `${fine.groupId}:${fine.membershipId}`;
      const reminder = reminders.get(key) || {
        contact,
        groupName: fine.group.name,
        amount: 0,
        fineIds: [],
        reasons: [],
      };
      reminder.amount += fine.amount;
      reminder.fineIds.push(fine.id);
      if (fine.reason) reminder.reasons.push(fine.reason);
      reminders.set(key, reminder);
    }

    for (const reminder of reminders.values()) {
      await prisma.fine.updateMany({
        where: { id: { in: reminder.fineIds }, status: "UNPAID" },
        data: { lastReminderAt: now },
      });
      const reasonSummary = reminder.reasons.length
        ? ` (${[...new Set(reminder.reasons)].slice(0, 2).join(", ")})`
        : "";
      await notify(
        reminder.contact,
        `PAMOJA: You have ${reminder.fineIds.length} unpaid fine(s) totalling KES ${Math.ceil(reminder.amount)} with ${reminder.groupName}${reasonSummary}. Open the Fines tab to pay.`.slice(0, 320)
      );
    }
  } finally {
    reminderRunActive = false;
  }
}

export function startFineReminderJob() {
  if (reminderTimer) return;
  const run = () => sendFineReminders().catch((error) => {
    console.error("[fines] reminder job failed:", error.message);
  });
  run();
  reminderTimer = setInterval(run, 60 * 60 * 1000);
  reminderTimer.unref?.();
}