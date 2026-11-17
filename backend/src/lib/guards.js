import { prisma } from "../db.js";
import { forbidden, notFound } from "./http.js";

// Group-scoped authorization helpers. These enforce the real rule: a user may
// only touch a group they belong to, and leader-only actions require that the
// user is the ACTIVE leader of *that* group.

export async function getGroupOr404(groupId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) throw notFound("Group not found.");
  return group;
}

// Returns the caller's membership in the group, or throws 403.
export async function requireMembership(userId, groupId) {
  const m = await prisma.membership.findUnique({
    where: { userId_groupId: { userId, groupId } },
  });
  if (!m) throw forbidden("You are not part of this group.");
  return m;
}

// Membership that must be fully ACTIVE (approved) — used for contributing,
// requesting loans, reading group data as a member.
export async function requireActiveMembership(userId, groupId) {
  const m = await requireMembership(userId, groupId);
  if (m.status !== "ACTIVE")
    throw forbidden("Your membership is still awaiting approval.");
  return m;
}

// The caller must be the ACTIVE leader of the group.
export async function requireGroupLeader(userId, groupId) {
  const m = await requireMembership(userId, groupId);
  if (m.role !== "LEADER" || m.status !== "ACTIVE")
    throw forbidden("Only the group leader can do that.");
  return m;
}
