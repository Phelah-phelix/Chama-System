import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, notFound, badRequest, conflict } from "../lib/http.js";
import { asString, asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireGroupLeader } from "../lib/guards.js";
import { notify } from "../services/sms.js";

const router = Router();
router.use(authRequired);

// POST /api/memberships/join  { token } -> { membership: { groupId, status } }
// New members join as PENDING; the leader approves them under View Group.
router.post(
  "/join",
  asyncHandler(async (req, res) => {
    const token = asString(req.body.token, "Token", { max: 8 }).toUpperCase();
    const group = await prisma.group.findUnique({ where: { token } });
    if (!group) throw badRequest("That token doesn't match any group.");

    const existing = await prisma.membership.findUnique({
      where: { userId_groupId: { userId: req.auth.id, groupId: group.id } },
    });

    let membership;
    if (!existing) {
      membership = await prisma.membership.create({
        data: { userId: req.auth.id, groupId: group.id, role: "MEMBER", status: "PENDING" },
      });
    } else if (existing.status === "REJECTED") {
      // Allow a previously-rejected user to request again.
      membership = await prisma.membership.update({
        where: { id: existing.id },
        data: { status: "PENDING" },
      });
    } else if (existing.status === "PENDING") {
      throw conflict("You've already requested to join this group. It's awaiting approval.");
    } else {
      throw conflict("You're already a member of this group.");
    }

    // Let the leader know someone is waiting.
    const leader = await prisma.user.findUnique({ where: { id: group.leaderId } });
    const me = await prisma.user.findUnique({ where: { id: req.auth.id } });
    if (leader?.contact) {
      notify(leader.contact, `PAMOJA: ${me?.name || "A member"} has requested to join "${group.name}". Approve them in your dashboard.`);
    }

    res.status(201).json({ membership: { groupId: group.id, status: membership.status } });
  })
);

// Helper: load a membership by id and ensure the caller leads its group.
async function loadForLeader(membershipId, userId) {
  const membership = await prisma.membership.findUnique({
    where: { id: membershipId },
    include: { user: true, group: true },
  });
  if (!membership) throw notFound("Membership not found.");
  await requireGroupLeader(userId, membership.groupId);
  return membership;
}

// POST /api/memberships/:id/approve -> { ok, membership }
router.post(
  "/:id/approve",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "membership id");
    const membership = await loadForLeader(id, req.auth.id);
    if (membership.role === "LEADER") throw badRequest("The leader is already active.");

    const updated = await prisma.membership.update({ where: { id }, data: { status: "ACTIVE" } });

    if (membership.user.contact) {
      notify(membership.user.contact, `PAMOJA: You've been approved to join "${membership.group.name}". You can now contribute and take part.`);
    }
    res.json({ ok: true, membership: { id: updated.id, status: updated.status } });
  })
);

// POST /api/memberships/:id/reject -> { ok }
router.post(
  "/:id/reject",
  asyncHandler(async (req, res) => {
    const id = asId(req.params.id, "membership id");
    const membership = await loadForLeader(id, req.auth.id);
    if (membership.role === "LEADER") throw badRequest("You can't reject the group leader.");

    await prisma.membership.update({ where: { id }, data: { status: "REJECTED" } });
    res.json({ ok: true });
  })
);

export default router;
