import { Router } from "express";
import { prisma } from "../db.js";
import { memberContributed } from "../lib/finance.js";
import { ksh } from "../lib/format.js";
import { stkPush } from "../services/mpesa.js";

const router = Router();

// Match a user by phone using the last 9 digits so 07.., +2547.. and stored
// variants all line up without throwing on odd input.
async function findUserByPhone(raw) {
  const last9 = String(raw || "").replace(/\D/g, "").slice(-9);
  if (last9.length < 9) return null;

  const users = await prisma.user.findMany({
    where: { contact: { not: null } },
    select: { id: true, name: true, contact: true },
  });

  return users.find((u) => String(u.contact || "").replace(/\D/g, "").slice(-9) === last9) || null;
}

async function getActiveMemberships(userId) {
  return prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    include: { group: true },
    orderBy: { joinedAt: "asc" },
  });
}

async function getTotalSavings(memberships) {
  let total = 0;
  for (const membership of memberships) {
    total += await memberContributed(membership.id);
  }
  return total;
}

// POST /api/ussd  (Africa's Talking USSD callback)
router.post("/", async (req, res) => {
  res.set("Content-Type", "text/plain");

  try {
    const phoneNumber = req.body?.phoneNumber || "";
    const text = String(req.body?.text || "");
    const parts = text.split("*").filter((s) => s !== "");
    const choice = parts[0];

    console.log("📱 USSD Request:", { phoneNumber, text, choice });

    const user = await findUserByPhone(phoneNumber);
    if (!user) {
      return res.send(
        "END ❌ This number is not registered on Pamoja.\n\n" +
          "📱 To register:\n" +
          "1. Download the Pamoja app\n" +
          "2. Sign up with this number\n" +
          "3. Or visit: https://pamoja-network.vercel.app\n\n" +
          "📞 Need help? SMS: 0110272019"
      );
    }

    const memberships = await getActiveMemberships(user.id);
    const firstName = user.name?.split(" ")[0] || "Amina";

    if (!choice) {
      return res.send(
        `CON ${firstName}, welcome to Pamoja Network\n\n` +
          `1. My balance\n` +
          `2. Contribute\n` +
          `3. Loans\n` +
          `4. Announcements\n` +
          `5. Next meeting\n` +
          `6. Group details\n` +
          `7. Help & support\n\n` +
          `0. Exit`
      );
    }

    if (choice === "1") {
      if (memberships.length === 0) {
        return res.send(
          "END 💰 MY BALANCE\n\n" +
            "Total Savings: KES 0.00\n\n" +
            "You are not an active member of any group yet.\n" +
            "Join a chama to start saving!"
        );
      }

      const total = await getTotalSavings(memberships);
      let breakdown = "";

      for (const membership of memberships) {
        const contributed = await memberContributed(membership.id);
        breakdown += `${membership.group.name}: ${ksh(contributed)}\n`;
      }

      return res.send(
        `END 💰 MY BALANCE\n\n` +
          `Total Savings: ${ksh(total)}\n\n` +
          `📊 Breakdown:\n${breakdown}\n` +
          `99. Back\n` +
          `00. Exit`
      );
    }

    if (choice === "2") {
      if (memberships.length === 0) {
        return res.send(
          "END ❌ You are not in any group.\n\n" +
            "Please join a chama first.\n" +
            "Contact your group administrator."
        );
      }

      if (!parts[1]) {
        let groupList = "CON CONTRIBUTE\n\nSelect group:\n";
        memberships.forEach((membership, index) => {
          groupList += `${index + 1}. ${membership.group.name}\n`;
        });
        groupList += `\n0. Back`;
        return res.send(groupList);
      }

      const groupIndex = Number.parseInt(parts[1], 10) - 1;
      if (Number.isNaN(groupIndex) || groupIndex < 0 || groupIndex >= memberships.length) {
        return res.send("END ❌ Invalid group selection.\n\n0. Main Menu");
      }

      if (!parts[2]) {
        const selected = memberships[groupIndex];
        return res.send(
          `CON CONTRIBUTE\n\n` +
            `Group: ${selected.group.name}\n` +
            `Enter amount (KES):\n\n` +
            `0. Back`
        );
      }

      const amount = Number.parseFloat(parts[2]);
      if (Number.isNaN(amount) || amount <= 0) {
        return res.send("END ❌ Invalid amount. Please try again.\n\n0. Main Menu");
      }

      const membership = memberships[groupIndex];
      const push = await stkPush({
        phone: phoneNumber,
        amount,
        accountRef: `${membership.group.name.slice(0, 12)}-${membership.id}`,
        description: `Chama contribution - ${membership.group.name}`,
      });

      await prisma.contribution.create({
        data: {
          groupId: membership.groupId,
          membershipId: membership.id,
          amount,
          method: "MPESA",
          status: push.simulated ? "PAID" : "PENDING",
          phone: phoneNumber || null,
          mpesaCheckoutId: push.checkoutId,
        },
      });

      const status = push.simulated ? "PAID" : "PENDING confirmation";
      const newTotal = await getTotalSavings(memberships);

      return res.send(
        `END ✅ M-PESA REQUEST SENT!\n\n` +
          `💵 Amount: ${ksh(amount)}\n` +
          `🏦 Group: ${membership.group.name}\n` +
          `📌 Status: ${status}\n` +
          `💰 Total Saved: ${ksh(newTotal)}\n\n` +
          `Enter your M-Pesa PIN to approve the payment.\n\n` +
          `0. Main Menu\n` +
          `00. Exit`
      );
    }

    if (choice === "3") {
      if (!parts[1]) {
        return res.send(
          `CON LOANS\n\n` +
            `1. Apply for loan\n` +
            `2. My loans\n` +
            `3. Loan status\n\n` +
            `0. Back`
        );
      }

      if (parts[1] === "1") {
        if (!parts[2]) {
          return res.send(
            `CON APPLY FOR LOAN\n\n` +
              `Enter amount (KES):\n\n` +
              `0. Back`
          );
        }

        const amount = Number.parseFloat(parts[2]);
        if (Number.isNaN(amount) || amount <= 0) {
          return res.send("END ❌ Invalid amount.\n\n0. Main Menu");
        }

        if (memberships.length === 0) {
          return res.send(
            "END ❌ You are not in any group.\n\n" +
              "Please join a chama first."
          );
        }

        const membership = memberships[0];
        const totalAmount = amount * 1.1;

        await prisma.loan.create({
          data: {
            groupId: membership.groupId,
            membershipId: membership.id,
            amount,
            termMonths: 6,
            purpose: "USSD loan request",
            riskScore: 0,
            riskBand: "LOW",
            status: "PENDING",
          },
        });

        return res.send(
          `END ✅ LOAN REQUEST SUBMITTED!\n\n` +
            `💳 Amount: ${ksh(amount)}\n` +
            `📊 Total Payable: ${ksh(totalAmount)}\n` +
            `📋 Status: Pending Approval\n` +
            `⏱️ Estimated Time: 24-48 hours\n\n` +
            `You will receive SMS confirmation.\n\n` +
            `0. Main Menu\n` +
            `00. Exit`
        );
      }

      if (parts[1] === "2") {
        const loans = await prisma.loan.findMany({
          where: {
            membershipId: { in: memberships.map((m) => m.id) },
          },
          orderBy: { createdAt: "desc" },
          take: 10,
        });

        if (loans.length === 0) {
          return res.send(
            "END 📋 MY LOANS\n\n" +
              "No loans found.\n\n" +
              "Apply for a loan today!\n\n" +
              "0. Main Menu"
          );
        }

        let loanList = "END 📋 MY LOANS\n\n";
        loans.forEach((loan, index) => {
          const statusEmoji = {
            PENDING: "⏳",
            APPROVED: "✅",
            REJECTED: "❌",
          }[loan.status] || "📌";

          loanList += `${index + 1}. ${statusEmoji} ${ksh(loan.amount)}\n`;
          loanList += `   Status: ${loan.status}\n\n`;
        });

        loanList += `0. Main Menu\n00. Exit`;
        return res.send(loanList);
      }

      if (parts[1] === "3") {
        const membershipIds = memberships.map((m) => m.id);
        const pending = await prisma.loan.count({ where: { membershipId: { in: membershipIds }, status: "PENDING" } });
        const approved = await prisma.loan.count({ where: { membershipId: { in: membershipIds }, status: "APPROVED" } });
        const rejected = await prisma.loan.count({ where: { membershipId: { in: membershipIds }, status: "REJECTED" } });

        return res.send(
          `END 📊 LOAN STATUS\n\n` +
            `⏳ Pending: ${pending}\n` +
            `✅ Approved: ${approved}\n` +
            `❌ Rejected: ${rejected}\n\n` +
            `0. Main Menu\n` +
            `00. Exit`
        );
      }
    }

    if (choice === "4") {
      const announcements = await prisma.announcement.findMany({
        orderBy: { createdAt: "desc" },
        take: 3,
      });

      if (announcements.length === 0) {
        return res.send(
          "END 📢 ANNOUNCEMENTS\n\n" +
            "No announcements at the moment.\n\n" +
            "Check back later!\n\n" +
            "0. Main Menu"
        );
      }

      let msg = "END 📢 ANNOUNCEMENTS\n\n";
      announcements.forEach((announcement) => {
        msg += `📌 ${announcement.title}\n`;
        msg += `${announcement.body}\n`;
        msg += `📅 ${new Date(announcement.createdAt).toLocaleDateString()}\n\n`;
      });
      msg += `0. Main Menu\n00. Exit`;
      return res.send(msg);
    }

    if (choice === "5") {
      const nextMeeting = await prisma.event.findFirst({
        where: { date: { gte: new Date() } },
        orderBy: { date: "asc" },
      });

      if (nextMeeting) {
        return res.send(
          `END 📅 NEXT MEETING\n\n` +
            `📋 ${nextMeeting.title || "Chama Meeting"}\n` +
            `📅 Date: ${new Date(nextMeeting.date).toLocaleDateString()}\n` +
            `📍 Venue: ${nextMeeting.venue || "TBD"}\n\n` +
            `0. Main Menu\n` +
            `00. Exit`
        );
      }

      return res.send(
        "END 📅 NEXT MEETING\n\n" +
          "No upcoming meetings scheduled.\n\n" +
          "Stay tuned for updates!\n\n" +
          "0. Main Menu\n" +
          "00. Exit"
      );
    }

    if (choice === "6") {
      const groupDetails = await Promise.all(
        memberships.map(async (membership, index) => {
          const memberCount = await prisma.membership.count({
            where: { groupId: membership.groupId, status: "ACTIVE" },
          });
          return `${index + 1}. ${membership.group.name} — ${memberCount} active members`;
        })
      );

      return res.send(
        `CON GROUP DETAILS\n\n` +
          `${groupDetails.join("\n") || "You are not in any group yet."}\n\n` +
          `0. Back to main menu\n` +
          `00. Exit`
      );
    }

    if (choice === "7") {
      return res.send(
        "CON HELP & SUPPORT\n\n" +
          "1. Report an issue with your contribution or loan\n" +
          "2. Ask for account and group support\n\n" +
          "Call: 0712345678\n" +
          "WhatsApp: +254 712 345 678\n\n" +
          "0. Back to main menu\n" +
          "00. Exit"
      );
    }

    if (choice === "0") {
      return res.send(
        "END 🙏 Thank you for using Pamoja Network!\n\n" +
          "Your financial journey matters to us.\n" +
          "Dial *384*17265# to return anytime.\n\n" +
          "📞 Support: 0712345678"
      );
    }

    if (choice === "99") {
      return res.send(
        `CON ${firstName}, welcome to Pamoja Network\n\n` +
          `1. My balance\n` +
          `2. Contribute\n` +
          `3. Loans\n` +
          `4. Announcements\n` +
          `5. Next meeting\n` +
          `6. Group details\n` +
          `7. Help & support\n\n` +
          `0. Exit`
      );
    }

    if (choice === "00") {
      return res.send(
        "END 🙏 Thank you for using Pamoja Network!\n\n" +
          "Your financial journey matters to us.\n" +
          "Dial *384*0110272019# to return anytime."
      );
    }

    return res.send(
      "END ❌ Invalid option. Please try again.\n\n" +
        "Dial *384*0110272019# to restart.\n" +
        "0. Main Menu\n" +
        "00. Exit"
    );
  } catch (error) {
    console.error("[ussd] error:", error.message);
    return res.send(
      "END Sorry, something went wrong. Please try again later.\n\n" +
        "📞 Support: 0712345678"
    );
  }
});

export default router;
