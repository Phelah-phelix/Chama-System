import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest, forbidden, notFound } from "../lib/http.js";
import { asId, asNumber, asString, normalizePhone } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import { notify } from "../services/sms.js";
import { stkPush } from "../services/mpesa.js";
import { refreshFineAmount } from "../services/fines.js";

const router = Router();
router.use(authRequired);

function serializeFine(fine) {
  return {
    id: fine.id,
    membershipId: fine.membershipId,
    memberName: fine.membership?.user?.name || "Member",
    amount: fine.amount,
    baseAmount: fine.baseAmount,
    dailyIncrease: fine.dailyIncrease,
    graceDays: fine.graceDays,
    accruedDays: fine.accruedDays,
    accrualStopped: Boolean(fine.accrualStoppedAt),
    paymentPending: Boolean(fine.mpesaCheckoutId && fine.status === "UNPAID"),
    reason: fine.reason || "",
    createdAt: fine.createdAt,
    paidAt: fine.paidAt,
    mpesaReceipt: fine.mpesaReceipt,
    method: fine.method,
    status: fine.status,
  };
}

// GET /api/fines/mine?groupId= -> member's fines and current accrued amounts.
router.get(
  "/mine",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);
    const rows = await prisma.fine.findMany({
      where: { groupId, membershipId: membership.id },
      include: { membership: { include: { user: true } } },
      orderBy: { createdAt: "desc" },
    });
    const fines = await Promise.all(rows.map(async (fine) =>
      serializeFine(await refreshFineAmount(fine))
    ));
    res.json({ fines, outstanding: fines.filter((fine) => fine.status === "UNPAID").reduce((sum, fine) => sum + fine.amount, 0) });
  })
);

// GET /api/fines?groupId=  -> { fines, members }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const [fines, members, policy] = await Promise.all([
      prisma.fine.findMany({
        where: { groupId },
        include: { membership: { include: { user: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.membership.findMany({
        where: { groupId, status: "ACTIVE" },
        include: { user: true },
        orderBy: { joinedAt: "asc" },
      }),
      prisma.group.findUnique({
        where: { id: groupId },
        select: { fineDailyIncrease: true, fineGraceDays: true, fineRemindersEnabled: true },
      }),
    ]);
    const accrued = await Promise.all(fines.map((fine) => refreshFineAmount(fine)));

    res.json({
      fines: accrued.map(serializeFine),
      policy,
      // For the "issue a fine" member dropdown (value = membershipId).
      members: members.map((m) => ({ id: m.id, name: m.user.name })),
    });
  })
);

// PUT /api/fines/policy { groupId, dailyIncrease, graceDays, remindersEnabled }
router.put(
  "/policy",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);
    const fineDailyIncrease = asNumber(req.body.dailyIncrease, "Daily fine increase", { min: 5, max: 100000, integer: true });
    const fineGraceDays = asNumber(req.body.graceDays, "Grace period", { min: 0, max: 365, integer: true });
    if (typeof req.body.remindersEnabled !== "boolean") throw badRequest("Reminder setting must be true or false.");

    const policy = await prisma.group.update({
      where: { id: groupId },
      data: {
        fineDailyIncrease,
        fineGraceDays,
        fineRemindersEnabled: req.body.remindersEnabled,
      },
      select: { fineDailyIncrease: true, fineGraceDays: true, fineRemindersEnabled: true },
    });
    res.json({ policy });
  })
);

// POST /api/fines  { groupId, membershipId, amount, reason } -> { fine }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const membershipId = asId(req.body.membershipId, "membershipId");
    const amount = asNumber(req.body.amount, "Amount", { min: 5, integer: true });
    const reason = asString(req.body.reason, "Reason", { max: 160 });

    // The fined member must belong to this group.
    const target = await prisma.membership.findUnique({ where: { id: membershipId } });
    if (!target || target.groupId !== groupId) throw badRequest("That member is not in this group.");

    const now = new Date();
    const fine = await prisma.fine.create({
      data: {
        groupId,
        membershipId,
        amount,
        baseAmount: amount,
        dailyIncrease: group.fineDailyIncrease,
        graceDays: group.fineGraceDays,
        lastReminderAt: now,
        reason,
        status: "UNPAID",
      },
      include: { membership: { include: { user: true } } },
    });

    const amountLabel = new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: "KES",
      maximumFractionDigits: 0,
    }).format(fine.amount);

    const fineNotice = `${fine.membership?.user?.name || "Member"} received a fine of ${amountLabel} for: ${fine.reason || "policy breach"}.`;

    await prisma.announcement.create({
      data: {
        groupId,
        authorId: req.auth.id,
        title: "Fine issued",
        body: fineNotice,
      },
    });

    const members = await prisma.membership.findMany({
      where: { groupId, status: "ACTIVE" },
      include: { user: true },
    });
    const numbers = members.map((m) => m.user.contact).filter(Boolean);
    if (numbers.length) {
      await notify(numbers, `PAMOJA — ${group.name}: ${fineNotice}`.slice(0, 320));
    }

    res.status(201).json({
      fine: {
        id: fine.id,
        memberName: fine.membership?.user?.name || "Member",
        amount: fine.amount,
        baseAmount: fine.baseAmount,
        dailyIncrease: fine.dailyIncrease,
        graceDays: fine.graceDays,
        accruedDays: fine.accruedDays,
        accrualStopped: false,
        paymentPending: false,
        reason: fine.reason || "",
        createdAt: fine.createdAt,
        status: fine.status,
      },
    });
  })
);

// POST /api/fines/:id/pay -> start M-Pesa payment as the fined member.
router.post(
  "/:id/pay",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "fine id");
    const fine = await prisma.fine.findUnique({
      where: { id },
      include: { membership: { include: { user: true } }, group: true },
    });
    if (!fine) throw notFound("Fine not found.");
    const membership = await requireActiveMembership(req.auth.id, fine.groupId);
    if (membership.id !== fine.membershipId) throw forbidden("Only the fined member can pay this fine.");
    if (fine.status !== "UNPAID") throw badRequest("This fine is not payable.");
    if (fine.mpesaCheckoutId) throw badRequest("A payment prompt is already pending for this fine.");
    const phone = normalizePhone(req.body?.phone || fine.membership.user.contact, "M-Pesa phone number");

    const current = await refreshFineAmount(fine);
    const push = await stkPush({
      phone,
      amount: current.amount,
      accountRef: `FINE${fine.id}`,
      description: "Fine payment",
    });
    const updated = await prisma.fine.update({
      where: { id },
      data: {
        mpesaCheckoutId: push.checkoutId,
        ...(push.simulated ? { status: "PAID", method: "MPESA", paidAt: new Date() } : {}),
      },
    });

    if (fine.membership.user.contact) {
      notify(
        fine.membership.user.contact,
        push.simulated
          ? `PAMOJA: Your fine of KES ${current.amount} was marked paid in simulator mode.`
          : `PAMOJA: M-Pesa payment prompt for your KES ${current.amount} fine from ${fine.group.name} was sent. Enter your PIN to pay.`
      );
    }
    res.json({
      fine: { id: updated.id, amount: updated.amount, status: updated.status, paymentPending: !push.simulated },
      mpesa: { simulated: push.simulated, checkoutId: push.checkoutId },
    });
  })
);

// POST /api/fines/:id/pay/cash — leader records cash already received.
router.post(
  "/:id/pay/cash",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "fine id");
    const fine = await prisma.fine.findUnique({ where: { id } });
    if (!fine) throw notFound("Fine not found.");
    await requireGroupLeader(req.auth.id, fine.groupId);
    if (req.body.cashReceived !== true) {
      throw badRequest("Confirm that you have received the cash from the member.");
    }

    const current = await refreshFineAmount(fine);
    const amount = asNumber(req.body.amount, "Payment amount", { min: 1, integer: true });
    if (amount !== Math.ceil(current.amount)) {
      throw badRequest(`Record the full fine amount of KES ${Math.ceil(current.amount)}.`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const currentFine = await tx.fine.findUnique({ where: { id } });
      if (!currentFine || currentFine.status !== "UNPAID") {
        throw badRequest("This fine is no longer payable.");
      }
      if (currentFine.mpesaCheckoutId) {
        throw badRequest("An M-Pesa payment is pending for this fine. Wait for its result before recording cash.");
      }
      return tx.fine.update({
        where: { id },
        data: {
          amount: current.amount,
          status: "PAID",
          method: "CASH",
          paidAt: new Date(),
        },
      });
    }, { isolationLevel: "Serializable" });

    res.status(201).json({
      fine: { id: updated.id, amount: updated.amount, method: updated.method, status: updated.status },
    });
  })
);

// POST /api/fines/:id/stop -> freeze future daily increases; the current balance remains due.
router.post(
  "/:id/stop",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "fine id");
    const fine = await prisma.fine.findUnique({ where: { id } });
    if (!fine) throw notFound("Fine not found.");
    await requireGroupLeader(req.auth.id, fine.groupId);
    if (fine.status !== "UNPAID") throw badRequest("Only an unpaid fine can be stopped.");
    if (fine.accrualStoppedAt) throw badRequest("Daily increases have already been stopped.");

    const current = await refreshFineAmount(fine);
    const updated = await prisma.fine.update({
      where: { id },
      data: { accrualStoppedAt: new Date() },
    });
    res.json({ ok: true, fine: { id: updated.id, amount: current.amount, accrualStopped: true } });
  })
);

// POST /api/fines/:id/waive  -> { ok }
router.post(
  "/:id/waive",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "fine id");
    const fine = await prisma.fine.findUnique({
      where: { id },
      include: { membership: { include: { user: true } } },
    });
    if (!fine) throw notFound("Fine not found.");
    await requireGroupLeader(req.auth.id, fine.groupId);
    if (fine.status !== "UNPAID") throw badRequest("Only an unpaid fine can be waived.");

    const current = await refreshFineAmount(fine);

    const updated = await prisma.fine.update({
      where: { id },
      data: { status: "WAIVED", amount: current.amount },
      include: { membership: { include: { user: true } } },
    });

    const amountLabel = new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: "KES",
      maximumFractionDigits: 0,
    }).format(updated.amount);

    const waiverNotice = `${updated.membership?.user?.name || "Member"}'s fine of ${amountLabel} was waived${updated.reason ? ` for: ${updated.reason}` : ""}.`;

    await prisma.announcement.create({
      data: {
        groupId: updated.groupId,
        authorId: req.auth.id,
        title: "Fine waived",
        body: waiverNotice,
      },
    });

    const members = await prisma.membership.findMany({
      where: { groupId: updated.groupId, status: "ACTIVE" },
      include: { user: true },
    });
    const numbers = members.map((m) => m.user.contact).filter(Boolean);
    if (numbers.length) {
      await notify(numbers, `PAMOJA — ${updated.groupId}: ${waiverNotice}`.slice(0, 320));
    }

    res.json({ ok: true, fine: { id: updated.id, status: updated.status } });
  })
);

export default router;
