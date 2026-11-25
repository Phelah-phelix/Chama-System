import { randomInt } from "node:crypto";
import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asId } from "../lib/validate.js";
import { authRequired } from "../middleware/authRequired.js";
import { requireActiveMembership, requireGroupLeader, getGroupOr404 } from "../lib/guards.js";

const router = Router();
router.use(authRequired);

function shuffle(items) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function serializeRound(round, callerMembershipId) {
  if (!round) return null;
  const members = round.members
    .sort((a, b) => a.position - b.position)
    .map((member) => ({
      membershipId: member.membershipId,
      name: member.membership.user.name,
      number: member.position,
      isMe: member.membershipId === callerMembershipId,
    }));

  return {
    id: round.id,
    status: round.status,
    createdAt: round.createdAt,
    members,
    myNumber: members.find((member) => member.isMe)?.number ?? null,
  };
}

// GET /api/merry-go-round?groupId= -> current round + active members
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.query.groupId, "groupId");
    await getGroupOr404(groupId);
    const membership = await requireActiveMembership(req.auth.id, groupId);

    const [round, groupMembers] = await Promise.all([
      prisma.merryGoRound.findFirst({
        where: { groupId, status: "OPEN" },
        include: {
          members: {
            include: { membership: { include: { user: true } } },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.membership.findMany({
        where: { groupId, status: "ACTIVE" },
        include: { user: { select: { name: true } } },
        orderBy: { joinedAt: "asc" },
      }),
    ]);

    res.json({
      round: serializeRound(round, membership.id),
      members: groupMembers.map((member) => ({ id: member.id, name: member.user.name })),
    });
  })
);

// POST /api/merry-go-round { groupId, membershipIds } -> { round }
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const groupId = asId(req.body.groupId, "groupId");
    await getGroupOr404(groupId);
    await requireGroupLeader(req.auth.id, groupId);

    const { membershipIds } = req.body;
    if (!Array.isArray(membershipIds) || membershipIds.length < 2) {
      throw badRequest("Select at least two active members for the round.");
    }
    const selectedIds = membershipIds.map((id) => asId(id, "Membership"));
    if (new Set(selectedIds).size !== selectedIds.length) {
      throw badRequest("A member can only be selected once.");
    }

    const selected = await prisma.membership.findMany({
      where: { groupId, status: "ACTIVE", id: { in: selectedIds } },
      select: { id: true },
    });
    if (selected.length !== selectedIds.length) {
      throw badRequest("Every selected member must be active in this group.");
    }

    const orderedIds = shuffle(selectedIds);
    const round = await prisma.$transaction(async (tx) => {
      await tx.merryGoRound.updateMany({
        where: { groupId, status: "OPEN" },
        data: { status: "COMPLETED" },
      });

      return tx.merryGoRound.create({
        data: {
          groupId,
          createdByUserId: req.auth.id,
          members: {
            create: orderedIds.map((membershipId, index) => ({
              membershipId,
              position: index + 1,
            })),
          },
        },
        include: {
          members: {
            include: { membership: { include: { user: true } } },
          },
        },
      });
    });

    res.status(201).json({ round: serializeRound(round, null) });
  })
);

export default router;
