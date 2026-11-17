import { prisma } from "../src/db.js";
import { hashPassword } from "../src/lib/auth.js";

// ---------------------------------------------------------------------------
// Demo seed for PAMOJA NETWORK. Creates a leader, several members, two groups
// and a realistic history of contributions, loans, events, announcements,
// fines and an emergency — enough to make every dashboard, report and forecast
// look alive. Re-running wipes and rebuilds the demo data.
//
//   Login for the demo:  name "Amina Wanjiru"  password "password123"
//   (every seeded user shares the password "password123")
// ---------------------------------------------------------------------------

const PASSWORD = "password123";

// A date `n` months back, on the 15th (stable buckets for the monthly series).
const monthsAgo = (n) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() - n, 15, 12, 0, 0);
};
const daysFromNow = (n) => new Date(Date.now() + n * 86400000);

async function wipe() {
  // Delete children before parents to respect foreign keys.
  await prisma.emergency.deleteMany();
  await prisma.fine.deleteMany();
  await prisma.loan.deleteMany();
  await prisma.contribution.deleteMany();
  await prisma.announcement.deleteMany();
  await prisma.event.deleteMany();
  await prisma.membership.deleteMany();
  await prisma.group.deleteMany();
  await prisma.user.deleteMany();
}

async function main() {
  console.log("Seeding Pamoja demo data…");
  await wipe();

  const passwordHash = await hashPassword(PASSWORD);
  const mkUser = (name, contact, monthlyIncome, role = "MEMBER", email) =>
    prisma.user.create({
      data: { name, email: email || null, contact, monthlyIncome, role, passwordHash },
    });

  // --- People --------------------------------------------------------------
  const amina = await mkUser("Amina Wanjiru", "254712345678", 85000, "LEADER", "amina@pamoja.demo");
  const brian = await mkUser("Brian Otieno", "254722000002", 45000);
  const christine = await mkUser("Christine Njeri", "254733000003", 60000);
  const david = await mkUser("David Kamau", "254701000004", 38000);
  const esther = await mkUser("Esther Achieng", "254745000005", 52000);

  // --- Group A: Umoja Savings Group (monthly) ------------------------------
  const umoja = await prisma.group.create({
    data: {
      name: "Umoja Savings Group",
      purpose: "Monthly savings and emergency support for our neighbourhood.",
      token: "UMOJA7",
      contributionAmount: 2000,
      cycle: "MONTHLY",
      leaderId: amina.id,
    },
  });

  const mkMember = (user, group, role, status) =>
    prisma.membership.create({ data: { userId: user.id, groupId: group.id, role, status } });

  const uAmina = await mkMember(amina, umoja, "LEADER", "ACTIVE");
  const uBrian = await mkMember(brian, umoja, "MEMBER", "ACTIVE");
  const uChristine = await mkMember(christine, umoja, "MEMBER", "ACTIVE");
  const uDavid = await mkMember(david, umoja, "MEMBER", "ACTIVE");
  // Esther is still awaiting approval — shows the pending/approval flow.
  await mkMember(esther, umoja, "MEMBER", "PENDING");

  // Six months of KES 2,000 monthly contributions from each active member.
  const umojaActive = [uAmina, uBrian, uChristine, uDavid];
  const contributions = [];
  for (let i = 5; i >= 0; i--) {
    for (const m of umojaActive) {
      contributions.push({
        groupId: umoja.id,
        membershipId: m.id,
        amount: 2000,
        method: "MPESA",
        status: "PAID",
        flagged: false,
        createdAt: monthsAgo(i),
        mpesaReceipt: "SIMRCT" + Math.random().toString(36).slice(2, 8).toUpperCase(),
      });
    }
  }
  // An anomalous payment this month (12,000 = 6× the usual) flagged for review.
  contributions.push({
    groupId: umoja.id,
    membershipId: uDavid.id,
    amount: 12000,
    method: "MPESA",
    status: "PAID",
    flagged: true,
    createdAt: monthsAgo(0),
    mpesaReceipt: "SIMRCTANOM1",
  });
  // A pending contribution (awaiting M-Pesa confirmation).
  contributions.push({
    groupId: umoja.id,
    membershipId: uBrian.id,
    amount: 2000,
    method: "MPESA",
    status: "PENDING",
    flagged: false,
    createdAt: new Date(),
    mpesaCheckoutId: "ws_CO_DEMO_PENDING_1",
  });
  await prisma.contribution.createMany({ data: contributions });

  // Loans: one approved (low risk), one pending (high risk) for the leader to decide.
  await prisma.loan.create({
    data: {
      groupId: umoja.id,
      membershipId: uBrian.id,
      amount: 10000,
      termMonths: 6,
      purpose: "School fees for the new term",
      riskScore: 0.28,
      riskBand: "LOW",
      status: "APPROVED",
      createdAt: monthsAgo(1),
    },
  });
  await prisma.loan.create({
    data: {
      groupId: umoja.id,
      membershipId: uDavid.id,
      amount: 30000,
      termMonths: 12,
      purpose: "Boda boda motorcycle deposit",
      riskScore: 0.72,
      riskBand: "HIGH",
      status: "PENDING",
    },
  });

  // Calendar: a past meeting and the next upcoming one.
  await prisma.event.createMany({
    data: [
      { groupId: umoja.id, title: "Monthly contribution meeting", date: monthsAgo(1), venue: "Amina's home, Kibera" },
      { groupId: umoja.id, title: "Quarterly review & elections", date: daysFromNow(9), venue: "Olympic Primary hall" },
    ],
  });

  // Announcements.
  await prisma.announcement.create({
    data: {
      groupId: umoja.id,
      authorId: amina.id,
      title: "Karibu to Umoja Savings!",
      body: "Thank you all for your faithful contributions. Remember to pay before the 5th of each month.",
      createdAt: monthsAgo(2),
    },
  });
  await prisma.announcement.create({
    data: {
      groupId: umoja.id,
      authorId: amina.id,
      title: "Quarterly review coming up",
      body: "We meet next week for our quarterly review and elections. Please attend — your voice matters.",
      createdAt: daysFromNow(-1),
    },
  });

  // Fines: one still owed, one already paid.
  await prisma.fine.createMany({
    data: [
      { groupId: umoja.id, membershipId: uDavid.id, amount: 200, reason: "Late contribution", status: "UNPAID", createdAt: monthsAgo(0) },
      { groupId: umoja.id, membershipId: uBrian.id, amount: 100, reason: "Missed the monthly meeting", status: "PAID", createdAt: monthsAgo(1) },
    ],
  });

  // A past emergency broadcast.
  await prisma.emergency.create({
    data: {
      groupId: umoja.id,
      type: "MEDICAL",
      message: "Mama Njeri is admitted at Kenyatta Hospital. Let us come together to support the family.",
      notified: umojaActive.length,
      createdAt: monthsAgo(1),
    },
  });

  // --- Group B: Biashara Boost (weekly) — gives the leader a 2nd group ------
  const biashara = await prisma.group.create({
    data: {
      name: "Biashara Boost",
      purpose: "Weekly working-capital pool for our small businesses.",
      token: "BIZ777",
      contributionAmount: 5000,
      cycle: "WEEKLY",
      leaderId: amina.id,
    },
  });
  const bAmina = await mkMember(amina, biashara, "LEADER", "ACTIVE");
  const bBrian = await mkMember(brian, biashara, "MEMBER", "ACTIVE");
  const bChristine = await mkMember(christine, biashara, "MEMBER", "ACTIVE");

  const bizContribs = [];
  for (const m of [bAmina, bBrian, bChristine]) {
    for (let w = 4; w >= 1; w--) {
      bizContribs.push({
        groupId: biashara.id,
        membershipId: m.id,
        amount: 5000,
        method: "MPESA",
        status: "PAID",
        flagged: false,
        createdAt: daysFromNow(-7 * w),
        mpesaReceipt: "SIMRCT" + Math.random().toString(36).slice(2, 8).toUpperCase(),
      });
    }
  }
  await prisma.contribution.createMany({ data: bizContribs });

  const [users, groups, contribCount, loanCount] = await Promise.all([
    prisma.user.count(),
    prisma.group.count(),
    prisma.contribution.count(),
    prisma.loan.count(),
  ]);

  console.log("Seed complete:");
  console.log(`  users:         ${users}`);
  console.log(`  groups:        ${groups}  (tokens: UMOJA7, BIZ777)`);
  console.log(`  contributions: ${contribCount}`);
  console.log(`  loans:         ${loanCount}`);
  console.log("\n  Log in as leader →  name: 'Amina Wanjiru'  password: 'password123'");
  console.log("  Members share the same password: 'password123'\n");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
