import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asId, asString, optionalString } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";

const router = Router();
router.use(authRequired);

// GET /api/events?groupId=  -> { events: [{ id, title, date, venue }] }
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireActiveMembership(req.auth.id, groupId);

    const events = await prisma.event.findMany({
      where: { groupId },
      orderBy: { date: "asc" },
    });
    res.json({
      events: events.map((e) => ({ id: e.id, title: e.title, date: e.date, venue: e.venue || "" })),
    });
  })
);

// POST /api/events  { groupId, title, date, venue } -> { event }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const title = asString(req.body.title, "Title", { max: 120 });
    const venue = optionalString(req.body.venue, "Venue", { max: 160 });
    const date = new Date(req.body.date);
    if (Number.isNaN(date.getTime())) throw badRequest("Please provide a valid date.");

    const event = await prisma.event.create({ data: { groupId, title, date, venue } });
    res.status(201).json({ event: { id: event.id, title: event.title, date: event.date, venue: event.venue || "" } });
  })
);

export default router;
