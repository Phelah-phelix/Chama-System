import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";
import { asId, asString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import {
  requireActiveMembership,
  requireGroupLeader,
  getGroupOr404,
} from "../lib/guards.js";
import { notify } from "../services/sms.js";

const router = Router();
router.use(authRequired);

// Members can see group alerts and their own requests; leaders can see all records.
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);

    const emergencies = await prisma.emergency.findMany({
      where: {
        groupId,
        ...(membership.role === "LEADER"
          ? {}
          : { OR: [{ isRequest: false }, { requestedByUserId: req.auth.id }] }),
      },
      include: { requestedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      emergencies: emergencies.map((e) => ({
        id: e.id,
        type: e.type,
        message: e.message,
        createdAt: e.createdAt,
        notified: e.notified,
        isRequest: e.isRequest,
        requestedByUserId: e.requestedByUserId,
        requestedByName: e.requestedBy?.name || null,
      })),
    });
  })
);

// POST /api/emergency/request { groupId, type, message }
// Records a private member request and notifies the active group leaders.
router.post(
  "/request",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);
    const type = asString(req.body.type, "Type", { max: 40 }).toUpperCase();
    const message = asString(req.body.message, "Message", { max: 480 });

    const leaders = await prisma.membership.findMany({
      where: { groupId, role: "LEADER", status: "ACTIVE", userId: { not: req.auth.id } },
      include: { user: true },
    });
    const numbers = [...new Set(leaders.map((member) => member.user.contact).filter(Boolean))];
    const requester = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth.id },
      select: { name: true },
    });
    let emergency = await prisma.emergency.create({
      data: {
        groupId,
        type,
        message,
        isRequest: true,
        requestedByUserId: req.auth.id,
      },
    });
    const notification = numbers.length
      ? await notify(numbers, `PAMOJA EMERGENCY REQUEST (${type}) — ${group.name}, from ${requester.name}: ${message}`.slice(0, 320))
      : { sent: 0 };
    if (notification.sent) {
      emergency = await prisma.emergency.update({
        where: { id: emergency.id },
        data: { notified: notification.sent },
      });
    }

    res.status(201).json({
      emergency: {
        id: emergency.id,
        type: emergency.type,
        message: emergency.message,
        createdAt: emergency.createdAt,
        notified: emergency.notified,
        isRequest: emergency.isRequest,
        requestedByUserId: emergency.requestedByUserId,
        requestedByName: requester.name,
      },
    });
  })
);

// POST /api/emergency  { groupId, type, message } -> { emergency }
// Broadcasts an urgent SMS to every active member and records how many were reached.
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);
    const type = asString(req.body.type, "Type", { max: 40 }).toUpperCase();
    const message = asString(req.body.message, "Message", { max: 480 });

    const members = await prisma.membership.findMany({
      where: { groupId, status: "ACTIVE" },
      include: { user: true },
    });
    const numbers = members.map((m) => m.user.contact).filter(Boolean);

    if (numbers.length) {
      await notify(numbers, `PAMOJA EMERGENCY (${type}) — ${group.name}: ${message}`.slice(0, 320));
    }

    const emergency = await prisma.emergency.create({
      data: { groupId, type, message, notified: numbers.length },
    });

    res.status(201).json({
      emergency: {
        id: emergency.id,
        type: emergency.type,
        message: emergency.message,
        createdAt: emergency.createdAt,
        notified: emergency.notified,
        isRequest: emergency.isRequest,
      },
    });
  })
);

export default router;
