import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";
import { asId, asString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireGroupLeader, getGroupOr404 } from "../lib/guards.js";
import { notify } from "../services/sms.js";

const router = Router();
router.use(authRequired);

// GET /api/emergency?groupId=  -> { emergencies: [{ id, type, message, createdAt, notified }] }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const emergencies = await prisma.emergency.findMany({
      where: { groupId },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      emergencies: emergencies.map((e) => ({
        id: e.id,
        type: e.type,
        message: e.message,
        createdAt: e.createdAt,
        notified: e.notified,
      })),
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
      },
    });
  })
);

export default router;
