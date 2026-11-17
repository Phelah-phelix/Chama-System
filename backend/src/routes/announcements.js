import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, notFound, forbidden } from "../lib/http.js";
import { asId, asString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, getGroupOr404 } from "../lib/guards.js";
import { listAnomalies } from "../services/anomaly.js";
import { notify } from "../services/sms.js";

const router = Router();
router.use(authRequired);

// GET /api/announcements?groupId=  -> { announcements, anomalies }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const [rows, anomalyList] = await Promise.all([
      prisma.announcement.findMany({
        where: { groupId },
        include: { author: true },
        orderBy: { createdAt: "desc" },
      }),
      listAnomalies(groupId),
    ]);

    res.json({
      announcements: rows.map((a) => ({
        id: a.id,
        title: a.title,
        body: a.body,
        authorName: a.author?.name || "Leader",
        createdAt: a.createdAt,
      })),
      // The announcements page surfaces flagged activity alongside notices.
      anomalies: anomalyList.map((x) => ({ id: x.id, memberName: x.memberName, reason: x.reason })),
    });
  })
);

// POST /api/announcements  { groupId, title, body } -> { announcement }
// Any active member may post; every active member is notified by SMS.
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    const group = await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);
    const title = asString(req.body.title, "Title", { max: 120 });
    const body = asString(req.body.body, "Message", { max: 2000 });

    const announcement = await prisma.announcement.create({
      data: { groupId, authorId: req.auth.id, title, body },
      include: { author: true },
    });

    // Broadcast to the group (fire-and-forget).
    const members = await prisma.membership.findMany({
      where: { groupId, status: "ACTIVE" },
      include: { user: true },
    });
    const numbers = members.map((m) => m.user.contact).filter(Boolean);
    if (numbers.length) notify(numbers, `PAMOJA — ${group.name}: ${title}. ${body}`.slice(0, 320));

    res.status(201).json({
      announcement: {
        id: announcement.id,
        title: announcement.title,
        body: announcement.body,
        authorName: announcement.author?.name || "Leader",
        createdAt: announcement.createdAt,
      },
    });
  })
);

// PUT /api/announcements/:id  { title, body } -> { announcement }
// Editable by the original author or the group leader.
router.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "announcement id");
    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) throw notFound("Announcement not found.");

    const membership = await requireActiveMembership(req.auth.id, existing.groupId);
    const isAuthor = existing.authorId === req.auth.id;
    const isLeader = membership.role === "LEADER";
    if (!isAuthor && !isLeader) throw forbidden("You can only edit your own announcements.");

    const title = asString(req.body.title, "Title", { max: 120 });
    const body = asString(req.body.body, "Message", { max: 2000 });
    const updated = await prisma.announcement.update({
      where: { id },
      data: { title, body },
      include: { author: true },
    });

    res.json({
      announcement: {
        id: updated.id,
        title: updated.title,
        body: updated.body,
        authorName: updated.author?.name || "Leader",
        createdAt: updated.createdAt,
      },
    });
  })
);

export default router;
