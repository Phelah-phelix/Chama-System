import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest } from "../lib/http.js";
import { asString, asEmail, asNumber, optionalString } from "../lib/validate.js";
import { hashPassword, verifyPassword, publicUser } from "../lib/auth.js";
import { authRequired } from "../middleware/authRequired.js";

const router = Router();
router.use(authRequired);

// PUT /api/users/me  { name, email, contact, monthlyIncome } -> { user }
router.put(
  "/me",
  asyncHandler(async (req, res) => {
    const name = asString(req.body.name, "Full name", { max: 80 });
    const email = asEmail(req.body.email);
    const contact = optionalString(req.body.contact, "Contact", { max: 40 });
    const monthlyIncome = asNumber(req.body.monthlyIncome ?? 0, "Monthly income", { min: 0 });

    // Names are unique — block collisions with a friendly message.
    const clash = await prisma.user.findUnique({ where: { name } });
    if (clash && clash.id !== req.auth.id) throw badRequest("That name is already taken.");

    const user = await prisma.user.update({
      where: { id: req.auth.id },
      data: { name, email, contact, monthlyIncome },
    });
    res.json({ user: publicUser(user) });
  })
);

// PUT /api/users/me/password  { current, next } -> { ok }
router.put(
  "/me/password",
  asyncHandler(async (req, res) => {
    const current = asString(req.body.current, "Current password", { max: 200 });
    const next = asString(req.body.next, "New password", { min: 6, max: 200 });

    const user = await prisma.user.findUnique({ where: { id: req.auth.id } });
    if (!user || !(await verifyPassword(current, user.passwordHash)))
      throw badRequest("Your current password is incorrect.");

    await prisma.user.update({
      where: { id: req.auth.id },
      data: { passwordHash: await hashPassword(next) },
    });
    res.json({ ok: true });
  })
);

// PUT /api/users/me/preferences  { sms, email, reminders } -> { preferences }
router.put(
  "/me/preferences",
  asyncHandler(async (req, res) => {
    const { sms, email, reminders } = req.body || {};
    const user = await prisma.user.update({
      where: { id: req.auth.id },
      data: { prefSms: Boolean(sms), prefEmail: Boolean(email), prefReminders: Boolean(reminders) },
    });
    res.json({ preferences: { sms: user.prefSms, email: user.prefEmail, reminders: user.prefReminders } });
  })
);

export default router;
