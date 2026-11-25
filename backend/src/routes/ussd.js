import { randomInt } from "node:crypto";
import { Router } from "express";
import { prisma } from "../db.js";
import {
  groupBalance,
  memberContributed,
  monthlyContributionSeries,
} from "../lib/finance.js";
import { ksh } from "../lib/format.js";
import { normalizePhone } from "../lib/validate.js";
import { refreshFineAmount } from "../services/fines.js";
import { evaluate } from "../services/anomaly.js";
import { forecastContributions, scoreLoan, detectLoanAnomaly } from "../services/ml.js";
import { notify } from "../services/sms.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();
const MAX_MENU_GROUPS = 8;
const MAX_USSD_LENGTH = 160;
const CATEGORIES = {
  "1": { category: "CHAMA", label: "Chama contribution" },
  "2": { category: "SAVINGS", savingsType: "GENERAL", label: "General savings" },
  "3": { category: "SAVINGS", savingsType: "TARGET", label: "Target savings" },
  "4": { category: "MERRY_GO_ROUND", label: "Merry-go-round" },
};

function menu(title, lines, options = []) {
  return limitUssdResponse(`CON ${title}\n\n${lines.join("\n")}${options.length ? `\n\n${options.join("\n")}` : ""}`);
}

function end(title, lines) {
  return limitUssdResponse(`END ${title}\n\n${lines.join("\n")}`);
}

function cleanUssdText(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[–—]/g, "-")
    .replace(/·/g, "-")
    .replace(/[^\x20-\x7E\n]/g, "")
    .replace(/[ \t]+/g, " ");
}

function limitUssdResponse(value) {
  const response = cleanUssdText(value);
  if (response.length <= MAX_USSD_LENGTH) return response;

  const header = response.match(/^(CON|END)\s/)?.[1] || "END";
  return `${header} ${response.slice(header.length + 1, MAX_USSD_LENGTH - header.length - 1)}`;
}

function pagedResponse(title, lines, page, pageSize = 3) {
  const safeLines = lines.map((line) => {
    const text = cleanUssdText(line);
    return text.length > 34 ? `${text.slice(0, 31)}...` : text;
  });
  const pages = Math.max(1, Math.ceil(safeLines.length / pageSize));
  const currentPage = Math.min(Math.max(0, page), pages - 1);
  const start = currentPage * pageSize;
  const content = safeLines.slice(start, start + pageSize);
  const hasNext = currentPage + 1 < pages;
  const prefix = hasNext ? "CON" : "END";
  const heading = `${prefix} ${cleanUssdText(title).slice(0, 23)} ${currentPage + 1}/${pages}`;
  const options = hasNext ? "\n\n9. Next page" : "";
  let response = `${heading}\n\n${content.join("\n")}${options}`;
  while (response.length > MAX_USSD_LENGTH && content.length > 1) {
    content.pop();
    response = `${heading}\n\n${content.join("\n")}${options}`;
  }
  return response.slice(0, MAX_USSD_LENGTH);
}

async function sendResult(res, result) {
  const response = await result;
  if (!res.headersSent) res.send(response);
}

function dateLabel(date) {
  return date
    ? new Date(date).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })
    : "—";
}

function amountInput(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && Number.isInteger(amount) && amount > 0 ? amount : null;
}

function kenyanPhoneKey(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const national = digits.startsWith("254")
    ? digits.slice(3)
    : digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return /^[17]\d{8}$/.test(national) ? national : null;
}

function groupNumber(value, memberships) {
  const index = Number(value) - 1;
  return Number.isInteger(index) && index >= 0 && index < memberships.length
    ? memberships[index]
    : null;
}

async function findUserByPhone(raw) {
  const target = kenyanPhoneKey(raw);
  if (!target) return null;
  const contacts = await prisma.user.findMany({
    where: { contact: { not: null } },
    select: { id: true, contact: true },
  });
  const matches = contacts.filter((user) => kenyanPhoneKey(user.contact) === target);
  if (matches.length !== 1) return null;
  return prisma.user.findUnique({
    where: { id: matches[0].id },
    select: {
      id: true,
      name: true,
      contact: true,
      email: true,
      prefSms: true,
      prefEmail: true,
      prefReminders: true,
      monthlyIncome: true,
    },
  });
}

async function getMemberships(userId) {
  return prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    include: { group: true },
    orderBy: { joinedAt: "asc" },
    take: MAX_MENU_GROUPS + 1,
  });
}

function groupChoices(memberships, _action, title) {
  if (!memberships.length) return "END You are not an active member of a group yet.";
  if (memberships.length > MAX_MENU_GROUPS) {
    return `END You belong to more than ${MAX_MENU_GROUPS} groups. Use the Pamoja app to choose a group.`;
  }
  return menu(title, memberships.map((membership, index) => `${index + 1}. ${membership.group.name}`), ["0. Back"]);
}

function groupCountHint(memberships) {
  return memberships.length > MAX_MENU_GROUPS
    ? `\nOnly the first ${MAX_MENU_GROUPS} groups are available by USSD. Use the app to access the rest.`
    : "";
}

async function findContributionTotal(membershipId, category) {
  const result = await prisma.contribution.aggregate({
    where: { membershipId, status: "PAID", ...(category ? { category } : {}) },
    _sum: { amount: true },
  });
  return result._sum.amount || 0;
}

async function savingsSummary(groupId, membershipId) {
  const [generalRows, generalWithdrawals, targetRows] = await Promise.all([
    prisma.contribution.findMany({
      where: { groupId, membershipId, category: "SAVINGS", savingsType: "GENERAL", status: "PAID" },
      select: { amount: true },
    }),
    prisma.savingsWithdrawal.findMany({
      where: { groupId, membershipId, targetSavingsId: null },
      select: { amount: true },
    }),
    prisma.targetSavings.findMany({
      where: { groupId, membershipId },
      include: {
        contributions: { where: { status: "PAID" }, select: { amount: true } },
        withdrawals: { select: { amount: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const generalBalance = Math.max(
    0,
    generalRows.reduce((sum, row) => sum + row.amount, 0)
      - generalWithdrawals.reduce((sum, row) => sum + row.amount, 0)
  );
  const targets = targetRows.map((target) => {
    const saved = target.contributions.reduce((sum, row) => sum + row.amount, 0);
    const withdrawn = target.withdrawals.reduce((sum, row) => sum + row.amount, 0);
    const balance = Math.max(0, saved - withdrawn);
    return {
      ...target,
      saved,
      balance,
      canWithdraw: new Date(target.targetDate) <= new Date() && balance > 0 && target.status !== "WITHDRAWN",
    };
  });
  return { generalBalance, targets };
}

async function paymentPrompt({ phone, amount, reference, description }) {
  return stkPush({ phone, amount, accountRef: reference, description });
}

async function createContributionPayment({ user, phoneNumber, membership, amount, category, savingsType = "GENERAL", targetId = null }) {
  let merryGoRoundId = null;
  if (category === "MERRY_GO_ROUND") {
    const round = await prisma.merryGoRound.findFirst({
      where: {
        groupId: membership.groupId,
        status: "OPEN",
        members: { some: { membershipId: membership.id } },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (!round) throw new Error("You are not assigned to an open merry-go-round round.");
    merryGoRoundId = round.id;
  }
  if (category === "SAVINGS" && savingsType === "TARGET") {
    const target = await prisma.targetSavings.findFirst({
      where: { id: targetId, groupId: membership.groupId, membershipId: membership.id, status: "ACTIVE" },
    });
    if (!target || new Date(target.targetDate) <= new Date()) throw new Error("That target plan is not accepting deposits.");
  }

  const anomaly = await evaluate({
    groupId: membership.groupId,
    amount,
    expectedAmount: membership.group.contributionAmount,
  });
  const labels = {
    CHAMA: ["CHAMA", "Chama contribution"],
    SAVINGS: ["SAV", "Savings contribution"],
    MERRY_GO_ROUND: ["MGR", "Merry-go-round contribution"],
  };
  const [reference, description] = labels[category];
  const push = await paymentPrompt({
    phone: phoneNumber,
    amount,
    reference: `${membership.group.token}-${reference}`,
    description,
  });
  const contribution = await prisma.contribution.create({
    data: {
      groupId: membership.groupId,
      membershipId: membership.id,
      amount,
      method: "MPESA",
      category,
      savingsType: category === "SAVINGS" ? savingsType : "GENERAL",
      targetSavingsId: category === "SAVINGS" ? targetId : null,
      merryGoRoundId,
      status: push.simulated ? "PAID" : "PENDING",
      flagged: anomaly.flagged,
      phone: phoneNumber || user.contact || null,
      mpesaCheckoutId: push.checkoutId,
    },
  });
  return { contribution, push };
}

async function payFine(fine, phone) {
  const current = await refreshFineAmount(fine);
  if (current.status !== "UNPAID") throw new Error("This fine is no longer payable.");
  if (current.mpesaCheckoutId) throw new Error("A payment prompt is already pending for this fine.");
  const push = await paymentPrompt({
    phone,
    amount: Math.ceil(current.amount),
    reference: `FINE${current.id}`,
    description: "Fine payment",
  });
  await prisma.fine.update({
    where: { id: current.id },
    data: {
      mpesaCheckoutId: push.checkoutId,
      ...(push.simulated ? { status: "PAID", paidAt: new Date() } : {}),
    },
  });
  return push;
}

async function payLoan(loan, phone, amount) {
  if (loan.status !== "APPROVED") throw new Error("Only approved loans can be repaid.");
  const reservation = await prisma.$transaction(async (tx) => {
    const pending = await tx.loanPayment.findFirst({ where: { loanId: loan.id, status: "PENDING" } });
    if (pending) throw new Error("A loan payment prompt is already pending.");
    const paid = await tx.loanPayment.aggregate({
      where: { loanId: loan.id, status: "PAID" },
      _sum: { amount: true },
    });
    const outstanding = Math.max(0, loan.amount - (paid._sum.amount || 0));
    if (amount > outstanding) throw new Error(`Amount exceeds the outstanding balance of ${ksh(outstanding)}.`);
    const payment = await tx.loanPayment.create({
      data: { loanId: loan.id, amount, phone, status: "PENDING" },
    });
    return { payment, outstanding };
  }, { isolationLevel: "Serializable" });

  let push;
  try {
    push = await paymentPrompt({
      phone,
      amount,
      reference: `LOAN${loan.id}`,
      description: "Loan repayment",
    });
  } catch (error) {
    await prisma.loanPayment.update({
      where: { id: reservation.payment.id },
      data: { status: "FAILED" },
    });
    throw error;
  }
  await prisma.loanPayment.update({
    where: { id: reservation.payment.id },
    data: {
      mpesaCheckoutId: push.checkoutId,
      ...(push.simulated ? { status: "PAID" } : {}),
    },
  });
  return { push, outstanding: reservation.outstanding };
}

function mainMenu(firstName) {
  return menu(`${cleanUssdText(firstName).slice(0, 18)}, Pamoja`, [
    "1. Dashboard",
    "2. Create Group",
    "3. My Chama",
    "4. Make Payment",
    "5. Announcements",
    "6. Calendar",
    "7. Loans",
    "8. Reports",
    "9. More",
  ], ["0. Exit"]);
}

async function showDashboard(memberships) {
  const groupIds = memberships.map((membership) => membership.groupId);
  if (!groupIds.length) return end("DASHBOARD", ["No active groups yet.", "Use Create Group or join with a group token in the app."]);
  const [contributions, memberCount, loans, fines] = await Promise.all([
    prisma.contribution.aggregate({ where: { groupId: { in: groupIds }, status: "PAID" }, _sum: { amount: true } }),
    prisma.membership.count({ where: { groupId: { in: groupIds }, status: "ACTIVE" } }),
    prisma.loan.findMany({
      where: { groupId: { in: groupIds }, status: "APPROVED" },
      select: { amount: true, payments: { where: { status: "PAID" }, select: { amount: true } } },
    }),
    prisma.fine.aggregate({ where: { membershipId: { in: memberships.map((membership) => membership.id) }, status: "UNPAID" }, _sum: { amount: true } }),
  ]);
  const outstanding = loans.reduce((sum, loan) => (
    sum + Math.max(0, loan.amount - loan.payments.reduce((paid, payment) => paid + payment.amount, 0))
  ), 0);
  return end("DASHBOARD", [
    `Groups: ${memberships.length}`,
    `Active group memberships: ${memberCount}`,
    `Paid contributions: ${ksh(contributions._sum.amount || 0)}`,
    `Your unpaid fines: ${ksh(fines._sum.amount || 0)}`,
    `Approved loans outstanding: ${ksh(outstanding)}`,
  ]);
}

async function handleCreateGroup(res, parts, user) {
  if (parts.length === 1) return menu("CREATE GROUP", ["Enter a group name (up to 80 characters)."], ["0. Back"]);
  const name = parts[1].trim();
  if (!name || name.length > 80) return res.send("END Enter a group name of 1-80 characters.");
  if (parts.length === 2) return menu("GROUP PURPOSE", ["Enter a short purpose (up to 400 characters)."], ["0. Back"]);
  const purpose = parts[2].trim();
  if (!purpose || purpose.length > 400) return res.send("END Enter a purpose of 1-400 characters.");
  if (parts.length === 3) return menu("CONTRIBUTION AMOUNT", ["Enter the required contribution per cycle in KES or type NONE for no fixed amount."], ["0. Back"]);
  const contributionAmount = parts[3].toUpperCase() === "NONE" ? 0 : Number(parts[3]);
  if (!Number.isFinite(contributionAmount) || contributionAmount < 0) return res.send("END Enter a valid contribution amount.");
  if (parts.length === 4) return menu("CONTRIBUTION CYCLE", ["1. Weekly", "2. Every two weeks", "3. Monthly"], ["0. Back"]);
  const cycle = { "1": "WEEKLY", "2": "BIWEEKLY", "3": "MONTHLY" }[parts[4]];
  if (!cycle) return res.send("END Choose a valid contribution cycle.");

  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let token = "";
  for (let attempt = 0; attempt < 20; attempt++) {
    token = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    if (!await prisma.group.findUnique({ where: { token }, select: { id: true } })) break;
  }
  const group = await prisma.group.create({
    data: {
      name,
      purpose,
      contributionAmount,
      cycle,
      fineDailyIncrease: 10,
      fineGraceDays: 3,
      fineRemindersEnabled: true,
      token,
      leaderId: user.id,
      memberships: { create: { userId: user.id, role: "LEADER", status: "ACTIVE" } },
    },
  });
  return res.send(end("GROUP CREATED", [
    group.name,
    `Contribution: ${ksh(group.contributionAmount)} per ${cycle.toLowerCase()}`,
    `Join token: ${group.token}`,
    "Share the token with members. Approve join requests in the Pamoja app.",
  ]));
}

async function handleMyChama(res, parts, memberships, user) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "3", "MY CHAMA — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group. Start again from My Chama.");
  if (parts.length === 2) {
    const options = [
      "1. Group details",
      "2. Contributions/forecast",
      "3. Savings",
      "4. Merry-go-round",
      "5. Debt (fines/loans)",
      "6. Emergency",
    ];
    if (membership.role === "LEADER") options.push("7. Leader tools");
    return res.send(menu("MY CHAMA", options, ["0. Back"]));
  }
  const area = parts[2];
  if (area === "1") {
    const [activeMembers, pendingMembers, balance, group] = await Promise.all([
      prisma.membership.count({ where: { groupId: membership.groupId, status: "ACTIVE" } }),
      prisma.membership.count({ where: { groupId: membership.groupId, status: "PENDING" } }),
      groupBalance(membership.groupId),
      prisma.group.findUnique({ where: { id: membership.groupId } }),
    ]);
    return res.send(end("VIEW GROUP", [
      group.name,
      group.purpose || "No purpose set",
      `Members: ${activeMembers}`,
      ...(membership.role === "LEADER" ? [`Join requests: ${pendingMembers}`, `Join token: ${group.token}`] : []),
      `Contribution: ${ksh(group.contributionAmount)} / ${group.cycle.toLowerCase()}`,
      `Estimated group balance: ${ksh(balance)}`,
    ]));
  }
  if (area === "2") {
    const [total, history, forecastData] = await Promise.all([
      memberContributed(membership.id),
      monthlyContributionSeries({ groupId: membership.groupId, membershipId: membership.id, months: 6 }),
      (async () => {
        const now = new Date();
        const futureLabels = [1, 2, 3].map((period) => new Date(now.getFullYear(), now.getMonth() + period, 1).toLocaleDateString("en-KE", { month: "short" }));
        return forecastContributions({
          history: await monthlyContributionSeries({ groupId: membership.groupId, membershipId: membership.id, months: 6 }),
          periods: 3,
          futureLabels,
        });
      })(),
    ]);
    const recent = history.slice(-3).map((month) => `${month.label}: ${ksh(month.amount)}`);
    return res.send(end("MY CONTRIBUTIONS & FORECAST", [
      `Paid total: ${ksh(total)}`,
      "Last 3 months:",
      ...(recent.length ? recent : ["No contribution history"]),
      `Next period forecast: ${ksh(forecastData.summary.nextPeriod)}`,
      "USSD shows forecast values; open the app to view the graph and confidence details.",
    ]));
  }
  if (area === "3") {
    const savings = await savingsSummary(membership.groupId, membership.id);
    const targets = savings.targets.slice(0, 3).map((target) => (
      `${target.reason}: ${ksh(target.balance)} / ${ksh(target.targetAmount)}${target.canWithdraw ? " (unlocked)" : ""}`
    ));
    if (parts.length === 3) {
      return res.send(menu("SAVINGS", [
        `General savings: ${ksh(savings.generalBalance)}`,
        "Target savings:",
        ...(targets.length ? targets : ["No target plans"]),
        "1. Withdraw general savings",
        "2. Withdraw an unlocked target",
      ], ["0. Back"]));
    }
    if (parts[3] === "1") {
      if (parts.length === 4) return res.send(menu("WITHDRAW GENERAL SAVINGS", [`Available: ${ksh(savings.generalBalance)}`, "Enter the amount to withdraw in KES."], ["0. Back"]));
      const amount = amountInput(parts[4]);
      if (!amount || amount > savings.generalBalance) return res.send("END Enter a valid amount within your available savings.");
      await prisma.savingsWithdrawal.create({
        data: { groupId: membership.groupId, membershipId: membership.id, amount },
      });
      return res.send(end("WITHDRAWAL RECORDED", [`Amount: ${ksh(amount)}`, "This is a ledger withdrawal. Contact your group leader for payout arrangements."]));
    }
    if (parts[3] === "2") {
      const withdrawable = savings.targets.filter((target) => target.canWithdraw);
      if (!withdrawable.length) return res.send(end("TARGET SAVINGS", ["No target plans are currently unlocked for withdrawal."]));
      if (parts.length === 4) return res.send(menu("SELECT TARGET TO WITHDRAW", withdrawable.slice(0, 8).map((target, index) => `${index + 1}. ${target.reason} — ${ksh(target.balance)}`), ["0. Back"]));
      const target = withdrawable[Number(parts[4]) - 1];
      if (!target) return res.send("END Invalid target selection.");
      if (parts.length === 5) return res.send(menu("CONFIRM TARGET WITHDRAWAL", [`Withdraw ${ksh(target.balance)} from ${target.reason}?`, "1. Confirm", "2. Cancel"], ["0. Back"]));
      if (parts[5] !== "1") return res.send(end("WITHDRAWAL CANCELLED", []));
      await prisma.$transaction(async (tx) => {
        await tx.savingsWithdrawal.create({
          data: { groupId: membership.groupId, membershipId: membership.id, targetSavingsId: target.id, amount: target.balance, reason: target.reason },
        });
        await tx.targetSavings.update({ where: { id: target.id }, data: { status: "WITHDRAWN" } });
      });
      return res.send(end("WITHDRAWAL RECORDED", [`Amount: ${ksh(target.balance)}`, "Contact your group leader for payout arrangements."]));
    }
    return res.send("END Choose a savings action.");
  }
  if (area === "4") {
    const round = await prisma.merryGoRound.findFirst({
      where: { groupId: membership.groupId, status: "OPEN" },
      include: { members: { include: { membership: { include: { user: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    if (!round) return res.send(end("MERRY-GO-ROUND", ["There is no open round."]));
    const order = round.members.sort((a, b) => a.position - b.position).map((member) => (
      `${member.position}. ${member.membership.user.name}${member.membershipId === membership.id ? " (you)" : ""}`
    ));
    const lines = [`Round #${round.id} - ${dateLabel(round.createdAt)}`, ...order, `Your position: ${round.members.find((member) => member.membershipId === membership.id)?.position || "not assigned"}`, "Use Make Payment to contribute."];
    return res.send(pagedResponse("MERRY-GO-ROUND", lines, parts.slice(3).filter((part) => part === "9").length));
  }
  if (area === "5") {
    const [fines, loans] = await Promise.all([
      prisma.fine.findMany({ where: { groupId: membership.groupId, membershipId: membership.id, status: "UNPAID" }, orderBy: { createdAt: "desc" } }),
      prisma.loan.findMany({
        where: { groupId: membership.groupId, membershipId: membership.id, status: "APPROVED" },
        include: { payments: { where: { status: "PAID" }, select: { amount: true } } },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const accruedFines = await Promise.all(fines.map(refreshFineAmount));
    const fineTotal = accruedFines.reduce((sum, fine) => sum + fine.amount, 0);
    const loanLines = loans.map((loan) => {
      const paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
      return `Loan #${loan.id}: ${ksh(Math.max(0, loan.amount - paid))} owing`;
    });
    return res.send(end("DEBT", [
      `Unpaid fines: ${ksh(fineTotal)}`,
      ...accruedFines.slice(0, 3).map((fine) => `Fine #${fine.id}: ${ksh(fine.amount)} — ${fine.reason || "Fine"}`),
      ...(loanLines.length ? loanLines.slice(0, 3) : ["No approved loans"]),
      "Choose Make Payment > Fines or Loan repayment to pay by M-Pesa.",
    ]));
  }
  if (area === "6") {
    const emergencies = await prisma.emergency.findMany({
      where: {
        groupId: membership.groupId,
        ...(membership.role === "LEADER" ? {} : { OR: [{ isRequest: false }, { requestedByUserId: user.id }] }),
      },
      orderBy: { createdAt: "desc" },
      take: 3,
    });
    const lines = emergencies.map((emergency) => `${emergency.type}: ${emergency.message.slice(0, 70)} · ${dateLabel(emergency.createdAt)}`);
    const opts = membership.role === "LEADER"
      ? ["1. View alerts", "2. Broadcast emergency"]
      : ["1. View alerts", "2. Send private emergency request"];
    if (parts.length === 3) return res.send(menu("EMERGENCY", opts, ["0. Back"]));
    if (parts[3] === "1") {
      return res.send(end("EMERGENCY", [...(lines.length ? lines : ["No alerts or requests."]), `${membership.role === "LEADER" ? "Use option 2 to alert all members." : "Use option 2 to notify your leaders privately."}`]));
    }
    if (parts[3] !== "2") return res.send(menu("EMERGENCY", [], opts));
    if (parts.length === 4) return res.send(menu("EMERGENCY TYPE", ["1. Medical", "2. Bereavement", "3. Security", "4. Financial", "5. Other"], ["0. Back"]));
    const type = { "1": "MEDICAL", "2": "BEREAVEMENT", "3": "SECURITY", "4": "FINANCIAL", "5": "OTHER" }[parts[4]];
    if (!type) return res.send("END Choose an emergency type.");
    if (parts.length === 5) return res.send(menu("EMERGENCY MESSAGE", ["Enter a brief description (up to 400 characters)."], ["0. Back"]));
    const message = parts.slice(5).join(" ").trim();
    if (!message || message.length > 400) return res.send("END Enter a description of 1-400 characters.");
    if (membership.role === "LEADER") {
      const active = await prisma.membership.findMany({
        where: { groupId: membership.groupId, status: "ACTIVE" },
        include: { user: { select: { contact: true } } },
      });
      const contacts = active.map((row) => row.user.contact).filter(Boolean);
      if (contacts.length) await notify(contacts, `PAMOJA EMERGENCY (${type}) — ${membership.group.name}: ${message}`.slice(0, 320));
      await prisma.emergency.create({ data: { groupId: membership.groupId, type, message, notified: contacts.length } });
      return res.send(end("ALERT SENT", [`Notified ${contacts.length} group member(s).`]));
    }
    const leaders = await prisma.membership.findMany({
      where: { groupId: membership.groupId, role: "LEADER", status: "ACTIVE" },
      include: { user: { select: { contact: true } } },
    });
    const contacts = [...new Set(leaders.map((row) => row.user.contact).filter(Boolean))];
    if (contacts.length) await notify(contacts, `PAMOJA EMERGENCY REQUEST (${type}) — ${membership.group.name}: ${message}`.slice(0, 320));
    await prisma.emergency.create({
      data: { groupId: membership.groupId, type, message, isRequest: true, requestedByUserId: user.id, notified: contacts.length },
    });
    return res.send(end("REQUEST SENT", ["Your group leaders have been notified."]));
  }
  if (area === "7" && membership.role === "LEADER") {
    const [pending, outstandingFines, activeMembers] = await Promise.all([
      prisma.membership.count({ where: { groupId: membership.groupId, status: "PENDING" } }),
      prisma.fine.count({ where: { groupId: membership.groupId, status: "UNPAID" } }),
      prisma.membership.count({ where: { groupId: membership.groupId, status: "ACTIVE" } }),
    ]);
    return res.send(end("LEADER TOOLS", [
      `Members awaiting approval: ${pending}`,
      `Unpaid fines: ${outstandingFines}`,
      `Active members: ${activeMembers}`,
      "Approve members, issue fines, manage rounds, and set group policies in the Pamoja app.",
    ]));
  }
  return res.send("END Choose a My Chama option.");
}

async function handlePayment(res, parts, memberships, phoneNumber, user) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "4", "MAKE PAYMENT — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group. Start again from Make Payment.");
  if (parts.length === 2) {
    return res.send(menu(`PAY ${cleanUssdText(membership.group.name).slice(0, 20)}`, [
      "1. Chama contribution",
      "2. General savings",
      "3. Target savings",
      "4. Merry-go-round",
      "5. Pay a fine",
      "6. Loan repayment",
    ], ["0. Back"]));
  }
  const selection = parts[2];
  const itemIndex = Number(parts[3]) - 1;
  const amountPosition = parts.length === 5 ? parts[4] : parts[3];

  if (selection === "5") {
    const fines = await prisma.fine.findMany({
      where: { groupId: membership.groupId, membershipId: membership.id, status: "UNPAID" },
      orderBy: { createdAt: "asc" },
    });
    const currentFines = await Promise.all(fines.map(refreshFineAmount));
    const payableFines = currentFines.filter((fine) => !fine.mpesaCheckoutId);
    if (!payableFines.length) return res.send(end("FINE PAYMENT", ["No payable unpaid fines."]));
    if (parts.length === 3) return res.send(menu("SELECT FINE", payableFines.slice(0, 8).map((fine, index) => `${index + 1}. #${fine.id} ${ksh(fine.amount)} · ${(fine.reason || "Fine").slice(0, 24)}`), ["0. Back"]));
    const fine = payableFines[itemIndex];
    if (!fine) return res.send("END Invalid fine selection.");
    const push = await payFine(fine, phoneNumber);
    return res.send(end("FINE PAYMENT", [
      `Amount: ${ksh(fine.amount)}`,
      push.simulated ? "Status: Paid (simulator)" : "M-Pesa prompt sent; enter your PIN.",
    ]));
  }

  if (selection === "6") {
    const loans = await prisma.loan.findMany({
      where: { groupId: membership.groupId, membershipId: membership.id, status: "APPROVED" },
      include: { payments: { where: { status: { in: ["PAID", "PENDING"] } }, select: { amount: true, status: true } } },
      orderBy: { createdAt: "desc" },
    });
    const payable = loans.map((loan) => {
      const paid = loan.payments.filter((payment) => payment.status === "PAID").reduce((sum, payment) => sum + payment.amount, 0);
      const pending = loan.payments.some((payment) => payment.status === "PENDING");
      return { ...loan, outstanding: Math.max(0, loan.amount - paid), pending };
    }).filter((loan) => loan.outstanding > 0);
    if (!payable.length) return res.send(end("LOAN REPAYMENT", ["No approved loan balance to repay."]));
    if (parts.length === 3) return res.send(menu("SELECT LOAN", payable.slice(0, 8).map((loan, index) => `${index + 1}. #${loan.id} ${ksh(loan.outstanding)}${loan.pending ? " (prompt pending)" : ""}`), ["0. Back"]));
    const loan = payable[itemIndex];
    if (!loan) return res.send("END Invalid loan selection.");
    if (loan.pending) return res.send(end("LOAN REPAYMENT", ["A payment prompt is already pending for this loan."]));
    if (parts.length === 4) return res.send(menu("LOAN REPAYMENT AMOUNT", [`Outstanding: ${ksh(loan.outstanding)}`, "Enter a whole amount in KES."], ["0. Back"]));
    const amount = amountInput(parts[4]);
    if (!amount || amount > loan.outstanding) return res.send("END Enter a whole amount within the outstanding balance.");
    const result = await payLoan(loan, phoneNumber, amount);
    return res.send(end("LOAN REPAYMENT", [
      `Amount: ${ksh(amount)}`,
      result.push.simulated ? "Status: Paid (simulator)" : "M-Pesa prompt sent; enter your PIN.",
    ]));
  }

  const config = CATEGORIES[selection];
  if (!config) return res.send("END Choose a valid payment category.");
  let target = null;
  if (config.savingsType === "TARGET") {
    const savings = await savingsSummary(membership.groupId, membership.id);
    const targets = savings.targets.filter((row) => row.status === "ACTIVE" && new Date(row.targetDate) > new Date());
    if (!targets.length) return res.send(end("TARGET SAVINGS", ["No active target savings plans. Create one in the Pamoja app first."]));
    if (parts.length === 3) return res.send(menu("SELECT TARGET", targets.slice(0, 8).map((row, index) => `${index + 1}. ${row.reason} · ${ksh(row.balance)} of ${ksh(row.targetAmount)}`), ["0. Back"]));
    target = targets[itemIndex];
    if (!target) return res.send("END Invalid target selection.");
    if (parts.length === 4) return res.send(menu("TARGET DEPOSIT", [`Goal: ${target.reason}`, "Enter amount in KES."], ["0. Back"]));
  } else if (parts.length === 3) {
    return res.send(menu(config.label.toUpperCase(), [
      "Enter amount in KES.",
      "You will receive an M-Pesa STK prompt.",
    ], ["0. Back"]));
  }

  const amount = amountInput(amountPosition);
  if (!amount) return res.send("END Enter a valid whole amount in KES.");
  const { contribution, push } = await createContributionPayment({
    user,
    phoneNumber,
    membership,
    amount,
    category: config.category,
    savingsType: config.savingsType || "GENERAL",
    targetId: target?.id || null,
  });
  return res.send(end("PAYMENT REQUEST", [
    config.label,
    `Amount: ${ksh(amount)}`,
    `Reference: ${contribution.id}`,
    push.simulated ? "Status: Paid (simulator)" : "M-Pesa prompt sent; enter your PIN.",
  ]));
}

async function handleAnnouncements(res, parts, memberships, user) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "5", "ANNOUNCEMENTS — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group selection.");
  if (parts.length === 2) {
    const canPost = true;
    return res.send(menu(`ANNOUNCEMENTS — ${membership.group.name}`, [
      "1. Read recent announcements",
      ...(canPost ? ["2. Post an announcement"] : []),
    ], ["0. Back"]));
  }
  if (parts[2] === "1") {
    const rows = await prisma.announcement.findMany({
      where: { groupId: membership.groupId },
      orderBy: { createdAt: "desc" },
      take: 3,
    });
    const lines = rows.length
      ? rows.flatMap((row) => [`${row.title.slice(0, 40)} - ${dateLabel(row.createdAt)}`, row.body.slice(0, 80)])
      : ["No announcements yet."];
    return res.send(pagedResponse("ANNOUNCEMENTS", lines, parts.slice(3).filter((part) => part === "9").length, 2));
  }
  if (parts[2] !== "2") return res.send("END Choose a valid announcement option.");
  if (parts.length === 3) return res.send(menu("ANNOUNCEMENT TITLE", ["Enter a title (up to 80 characters)."], ["0. Back"]));
  const title = parts[3].trim();
  if (!title || title.length > 80) return res.send("END Enter a title of 1-80 characters.");
  if (parts.length === 4) return res.send(menu("ANNOUNCEMENT MESSAGE", ["Enter the message (up to 350 characters)."], ["0. Back"]));
  const body = parts.slice(4).join(" ").trim();
  if (!body || body.length > 350) return res.send("END Enter a message of 1-350 characters.");
  await prisma.announcement.create({ data: { groupId: membership.groupId, authorId: user.id, title, body } });
  const groupMembers = await prisma.membership.findMany({
    where: { groupId: membership.groupId, status: "ACTIVE" },
    include: { user: { select: { contact: true } } },
  });
  const contacts = groupMembers.map((row) => row.user.contact).filter(Boolean);
  if (contacts.length) await notify(contacts, `PAMOJA — ${membership.group.name}: ${title}. ${body}`.slice(0, 320));
  return res.send(end("ANNOUNCEMENT POSTED", [`${title}`, `SMS sent to ${contacts.length} member(s).`]));
}

async function handleCalendar(res, parts, memberships, user) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "6", "CALENDAR — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group selection.");
  if (parts.length === 2) {
    const options = ["1. View upcoming events"];
    if (membership.role === "LEADER") options.push("2. Add an event");
    return res.send(menu(`CALENDAR — ${membership.group.name}`, options, ["0. Back"]));
  }
  if (parts[2] === "1") {
    const events = await prisma.event.findMany({
      where: { groupId: membership.groupId, date: { gte: new Date() } },
      orderBy: { date: "asc" },
      take: 4,
    });
    const lines = events.length
      ? events.map((event) => `${event.title} - ${dateLabel(event.date)} - ${event.venue || "Venue TBD"}`)
      : ["No upcoming events."];
    return res.send(pagedResponse("UPCOMING EVENTS", lines, parts.slice(3).filter((part) => part === "9").length, 2));
  }
  if (parts[2] !== "2" || membership.role !== "LEADER") return res.send("END Choose a valid calendar option.");
  if (parts.length === 3) return res.send(menu("EVENT TITLE", ["Enter event title (up to 80 characters)."], ["0. Back"]));
  const title = parts[3].trim();
  if (!title || title.length > 80) return res.send("END Enter an event title of 1-80 characters.");
  if (parts.length === 4) return res.send(menu("EVENT DATE", ["Enter date as YYYY-MM-DD."], ["0. Back"]));
  const date = new Date(`${parts[4]}T12:00:00`);
  if (Number.isNaN(date.getTime()) || date <= new Date()) return res.send("END Enter a valid future date as YYYY-MM-DD.");
  if (parts.length === 5) return res.send(menu("EVENT VENUE", ["Enter venue (or type NONE)."], ["0. Back"]));
  const venue = parts.slice(5).join(" ").trim();
  await prisma.event.create({ data: { groupId: membership.groupId, title, date, venue: venue.toUpperCase() === "NONE" ? "" : venue.slice(0, 160) } });
  return res.send(end("EVENT ADDED", [`${title} · ${dateLabel(date)}`, venue.toUpperCase() === "NONE" ? "No venue set." : venue]));
}

async function handleLoans(res, parts, memberships, user, phoneNumber) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "7", "LOANS — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group selection.");
  if (parts.length === 2) {
    const options = ["1. My loan requests", "2. Apply for a loan", "3. Repay a loan"];
    if (membership.role === "LEADER") options.push("4. Review pending requests");
    return res.send(menu(`LOANS — ${membership.group.name}`, options, ["0. Back"]));
  }
  if (parts[2] === "1") {
    const loans = await prisma.loan.findMany({
      where: { membershipId: membership.id },
      include: { payments: { where: { status: "PAID" }, select: { amount: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    });
    return res.send(end("MY LOANS", loans.length
      ? loans.flatMap((loan) => {
        const paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
        return [`#${loan.id} ${ksh(loan.amount)} · ${loan.status}`, ...(loan.status === "APPROVED" ? [`Outstanding: ${ksh(Math.max(0, loan.amount - paid))}`] : [])];
      })
      : ["No loan requests yet."]));
  }
  if (parts[2] === "2") {
    if (parts.length === 3) return res.send(menu("LOAN APPLICATION", ["Enter requested amount in KES."], ["0. Back"]));
    const amount = amountInput(parts[3]);
    if (!amount) return res.send("END Enter a valid whole loan amount.");
    if (parts.length === 4) return res.send(menu("LOAN TERM", ["Enter repayment term in months (1-60)."], ["0. Back"]));
    const termMonths = Number(parts[4]);
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 60) return res.send("END Loan term must be 1-60 months.");
    if (parts.length === 5) return res.send(menu("LOAN PURPOSE", ["Enter a short purpose (up to 150 characters)."], ["0. Back"]));
    const purpose = parts.slice(5).join(" ").trim();
    if (!purpose || purpose.length > 150) return res.send("END Enter a purpose of 1-150 characters.");
    const [contributed, poolBalance, pendingLoan] = await Promise.all([
      memberContributed(membership.id),
      groupBalance(membership.groupId),
      prisma.loan.findFirst({ where: { membershipId: membership.id, status: "PENDING" } }),
    ]);
    const issues = [];
    if (contributed <= 0) issues.push("Make a paid contribution before applying.");
    if (amount > contributed * 3) issues.push("The request cannot exceed 3x your paid contributions.");
    if (amount > Math.max(0, poolBalance)) issues.push("The request exceeds the group pool balance.");
    if (pendingLoan) issues.push("You already have a pending request.");
    if (issues.length) return res.send(end("LOAN NOT SUBMITTED", issues));
    const [scored, anomaly] = await Promise.all([
      scoreLoan({ amount, termMonths, monthlyIncome: user.monthlyIncome || 0, contributed, poolBalance }),
      detectLoanAnomaly({ amount, termMonths, monthlyIncome: user.monthlyIncome || 0, contributed, poolBalance }),
    ]);
    const autoReject = scored.score >= 0.67;
    const loan = await prisma.loan.create({
      data: {
        groupId: membership.groupId,
        membershipId: membership.id,
        amount,
        termMonths,
        purpose,
        riskScore: scored.score,
        riskBand: scored.band,
        status: autoReject ? "REJECTED" : "PENDING",
        decisionReason: autoReject ? `Automatically rejected due to predicted default risk (${Math.round(scored.score * 100)}%).` : null,
        anomalyFlag: Boolean(anomaly?.alert),
        anomalyScore: anomaly?.score || 0,
        anomalySeverity: anomaly?.severity || "NONE",
        anomalyReason: anomaly?.reason || null,
      },
    });
    return res.send(end("LOAN REQUEST", [
      `Request #${loan.id}: ${ksh(amount)} for ${termMonths} month(s)`,
      `Risk band: ${loan.riskBand}`,
      `Status: ${loan.status}`,
    ]));
  }
  if (parts[2] === "3") {
    const loans = await prisma.loan.findMany({
      where: { membershipId: membership.id, status: "APPROVED" },
      include: { payments: { where: { status: { in: ["PAID", "PENDING"] } }, select: { amount: true, status: true } } },
      orderBy: { createdAt: "desc" },
    });
    const payable = loans.map((loan) => {
      const paid = loan.payments.filter((payment) => payment.status === "PAID").reduce((sum, payment) => sum + payment.amount, 0);
      return { ...loan, outstanding: Math.max(0, loan.amount - paid), pending: loan.payments.some((payment) => payment.status === "PENDING") };
    }).filter((loan) => loan.outstanding > 0);
    if (!payable.length) return res.send(end("LOAN REPAYMENT", ["No approved loan balance to repay."]));
    if (parts.length === 3) return res.send(menu("SELECT LOAN", payable.slice(0, 8).map((loan, index) => `${index + 1}. #${loan.id} ${ksh(loan.outstanding)}${loan.pending ? " (pending)" : ""}`), ["0. Back"]));
    const loan = payable[Number(parts[3]) - 1];
    if (!loan) return res.send("END Invalid loan selection.");
    if (loan.pending) return res.send(end("LOAN REPAYMENT", ["A payment prompt is already pending."]));
    if (parts.length === 4) return res.send(menu("REPAY LOAN", [`Outstanding: ${ksh(loan.outstanding)}`, "Enter payment amount in KES."], ["0. Back"]));
    const amount = amountInput(parts[4]);
    if (!amount || amount > loan.outstanding) return res.send("END Enter an amount within the outstanding balance.");
    const result = await payLoan(loan, phoneNumber, amount);
    return res.send(end("LOAN REPAYMENT", [
      `Amount: ${ksh(amount)}`,
      result.push.simulated ? "Status: Paid (simulator)" : "M-Pesa prompt sent; enter your PIN.",
    ]));
  }
  if (parts[2] === "4" && membership.role === "LEADER") {
    const pending = await prisma.loan.findMany({
      where: { groupId: membership.groupId, status: "PENDING" },
      include: { membership: { include: { user: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
      take: 8,
    });
    if (!pending.length) return res.send(end("LOAN REQUESTS", ["No requests are awaiting review."]));
    if (parts.length === 3) return res.send(menu("PENDING LOANS", pending.map((loan, index) => `${index + 1}. ${loan.membership.user.name} · ${ksh(loan.amount)} · ${loan.riskBand} risk`), ["0. Back"]));
    const loan = pending[Number(parts[3]) - 1];
    if (!loan) return res.send("END Invalid loan selection.");
    if (parts.length === 4) return res.send(menu(`LOAN #${loan.id}`, [`${loan.membership.user.name} requests ${ksh(loan.amount)}`, `Risk: ${loan.riskBand} (${Math.round(loan.riskScore * 100)}%)`, "1. Approve", "2. Decline"], ["0. Back"]));
    if (parts[4] === "1") await prisma.loan.update({ where: { id: loan.id }, data: { status: "APPROVED" } });
    else if (parts[4] === "2") await prisma.loan.update({ where: { id: loan.id }, data: { status: "REJECTED" } });
    else return res.send("END Choose approve or decline.");
    if (loan.membership.user.contact) await notify(loan.membership.user.contact, `PAMOJA: Your loan request of ${ksh(loan.amount)} from ${membership.group.name} was ${parts[4] === "1" ? "approved" : "declined"}.`);
    return res.send(end("LOAN DECISION RECORDED", [`Request #${loan.id} ${parts[4] === "1" ? "approved" : "declined"}.`]));
  }
  return res.send("END Choose a valid loan option.");
}

async function handleReports(res, parts, memberships) {
  if (parts.length === 1) return res.send(groupChoices(memberships, "8", "REPORTS — SELECT GROUP"));
  const membership = groupNumber(parts[1], memberships);
  if (!membership) return res.send("END Invalid group selection.");
  const [contributions, balance, loans, fines, members, monthly] = await Promise.all([
    prisma.contribution.aggregate({ where: { groupId: membership.groupId, status: "PAID" }, _sum: { amount: true } }),
    groupBalance(membership.groupId),
    prisma.loan.findMany({
      where: { groupId: membership.groupId, status: "APPROVED" },
      include: { payments: { where: { status: "PAID" }, select: { amount: true } } },
    }),
    prisma.fine.aggregate({ where: { groupId: membership.groupId, status: "PAID" }, _sum: { amount: true } }),
    prisma.membership.findMany({
      where: { groupId: membership.groupId, status: "ACTIVE" },
      include: { user: { select: { name: true } } },
      orderBy: { joinedAt: "asc" },
      take: 6,
    }),
    monthlyContributionSeries({ groupId: membership.groupId, months: 3 }),
  ]);
  const approved = loans.reduce((totals, loan) => {
    const paid = loan.payments.reduce((sum, payment) => sum + payment.amount, 0);
    totals.disbursed += loan.amount;
    totals.outstanding += Math.max(0, loan.amount - paid);
    return totals;
  }, { disbursed: 0, outstanding: 0 });
  const memberTotals = await Promise.all(members.map(async (member) => (
    `${member.user.name}: ${ksh(await memberContributed(member.id))}`
  )));
  return res.send(pagedResponse(`REPORT - ${membership.group.name}`, [
    `Paid contributions: ${ksh(contributions._sum.amount || 0)}`,
    `Paid fines: ${ksh(fines._sum.amount || 0)}`,
    `Loans disbursed: ${ksh(approved.disbursed)}`,
    `Loan balance: ${ksh(approved.outstanding)}`,
    `Estimated group balance: ${ksh(balance)}`,
    "Contributions by month:",
    ...monthly.map((month) => `${month.label}: ${ksh(month.amount)}`),
    "Member contribution totals:",
    ...(memberTotals.length ? memberTotals : ["No active members"]),
    ...(members.length >= 6 ? ["For the full statement, open Reports in the Pamoja app."] : []),
  ], parts.slice(2).filter((part) => part === "9").length));
}

async function handleMore(res, parts, user) {
  if (parts.length === 1) return res.send(menu("MORE", [
    "1. Chatbot",
    "2. Settings",
    "3. Help & support",
    "4. Profile summary",
  ], ["0. Back"]));
  if (parts[1] === "1") {
    if (parts.length === 2) return res.send(menu("CHATBOT — RAFIKI", ["Type a question about payments, loans, savings, reports, meetings, or groups."], ["0. Back"]));
    const question = parts.slice(2).join(" ").toLowerCase();
    const answers = [
      [["loan", "borrow"], "Use Loans to apply, check approval, or repay an approved loan. Loan applications are risk-scored."],
      [["fine"], "Use Make Payment > Pay a fine to choose an unpaid fine and receive an M-Pesa prompt."],
      [["save", "saving", "withdraw"], "Savings has flexible general savings and locked target plans. Withdrawals can be recorded by USSD when eligible; cash payout is arranged with your leader."],
      [["contribut", "pay", "mpesa"], "Make Payment supports chama contributions, general/target savings, merry-go-round contributions, fines, and loan repayments. Payments are via M-Pesa STK prompt."],
      [["group", "create"], "Use Create Group to set up a chama. Share its generated join token with members."],
      [["meeting", "calendar", "event"], "Use Calendar to view upcoming group events. Leaders can add events by USSD."],
      [["report", "statement"], "Reports shows contribution totals by month, member totals, fines, loans, and estimated balance. Use the app for the detailed ledger and PDF."],
      [["emergency", "urgent"], "Use My Chama > Emergency to view alerts or raise a private request to your leader. Leaders can broadcast urgent notices."],
      [["announcement", "notice"], "Use Announcements to read recent group notices or post a new notice."],
    ];
    const answer = answers.find(([words]) => words.some((word) => question.includes(word)))?.[1]
      || "I can help with groups, contributions, savings, payments, loans, fines, reports, calendar, announcements, and emergencies. Try a more specific question.";
    return res.send(end("RAFIKI", [answer]));
  }
  if (parts[1] === "2") {
    if (parts.length === 2) return res.send(menu("SETTINGS", [
      `SMS notifications: ${user.prefSms ? "On" : "Off"}`,
      `Email notifications: ${user.prefEmail ? "On" : "Off"}`,
      `Payment reminders: ${user.prefReminders ? "On" : "Off"}`,
      "1. Change SMS notifications",
      "2. Change email notifications",
      "3. Change payment reminders",
    ], ["0. Back"]));
    const field = { "1": "prefSms", "2": "prefEmail", "3": "prefReminders" }[parts[2]];
    if (!field) return res.send("END Choose a valid setting.");
    if (parts.length === 3) return res.send(menu("CHANGE SETTING", ["1. Turn on", "2. Turn off"], ["0. Back"]));
    if (parts[3] !== "1" && parts[3] !== "2") return res.send("END Choose turn on or turn off.");
    await prisma.user.update({ where: { id: user.id }, data: { [field]: parts[3] === "1" } });
    return res.send(end("SETTING UPDATED", [`${field === "prefSms" ? "SMS notifications" : field === "prefEmail" ? "Email notifications" : "Payment reminders"}: ${parts[3] === "1" ? "On" : "Off"}`]));
  }
  if (parts[1] === "3") return res.send(end("HELP & SUPPORT", [
    "Dial the Pamoja USSD code to reopen this menu.",
    "Use the Pamoja app for password changes, detailed reports, member approvals, and group policy settings.",
    "For account help, contact your group leader.",
  ]));
  if (parts[1] === "4") return res.send(end("PROFILE", [
    user.name,
    `Phone: ${user.contact || "Not set"}`,
    `Email: ${user.email || "Not set"}`,
    `Monthly income: ${ksh(user.monthlyIncome || 0)}`,
    "Update profile and password in the Pamoja app.",
  ]));
  return res.send("END Choose a valid More option.");
}

// Africa's Talking sends URL-encoded fields: sessionId, serviceCode, phoneNumber, text.
router.post("/", async (req, res) => {
  res.set("Content-Type", "text/plain");
  try {
    const phoneNumber = req.body?.phoneNumber || req.body?.phone_number || req.body?.msisdn || "";
    const parts = String(req.body?.text || "").split("*").map((part) => part.trim()).filter(Boolean);
    const user = await findUserByPhone(phoneNumber);
    if (!user) {
      return res.send("END This number is not registered on Pamoja. Sign up in the Pamoja app using this phone number.");
    }
    const paymentPhone = normalizePhone(phoneNumber, "USSD phone number");

    if (parts.at(-1) === "00") return res.send("END Thank you for using Pamoja Network.");
    if (parts.at(-1) === "0") {
      if (parts.length === 1) return res.send("END Thank you for using Pamoja Network.");
      parts.pop();
    }
    const memberships = await getMemberships(user.id);
    if (!parts.length) return res.send(mainMenu(user.name?.split(" ")[0] || "Welcome"));

    switch (parts[0]) {
      case "1":
        return res.send(await showDashboard(memberships));
      case "2":
        return sendResult(res, handleCreateGroup(res, parts, user));
      case "3":
        return sendResult(res, handleMyChama(res, parts, memberships, user));
      case "4":
        return sendResult(res, handlePayment(res, parts, memberships, paymentPhone, user));
      case "5":
        return sendResult(res, handleAnnouncements(res, parts, memberships, user));
      case "6":
        return sendResult(res, handleCalendar(res, parts, memberships, user));
      case "7":
        return sendResult(res, handleLoans(res, parts, memberships, user, paymentPhone));
      case "8":
        return sendResult(res, handleReports(res, parts, memberships));
      case "9":
        return sendResult(res, handleMore(res, parts, user));
      default:
        return res.send("END Invalid option. Dial the Pamoja USSD code to start again.");
    }
  } catch (error) {
    console.error("[ussd] error:", error.message);
    return res.send(`END ${error.message || "Sorry, something went wrong. Please try again later."}`);
  }
});

export default router;
