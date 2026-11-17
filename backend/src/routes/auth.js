import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler, badRequest, unauthorized } from "../lib/http.js";
import { asString, asEmail, asNumber, asEnum, optionalString } from "../lib/validate.js";
import { hashPassword, verifyPassword, signToken, publicUser } from "../lib/auth.js";
import { authRequired } from "../middleware/authRequired.js";

const router = Router();

// POST /api/auth/register
// { name, email, contact, monthlyIncome, password, role } -> { token, user }
router.post(
  "/register",
  asyncHandler(async (req, res) => {
    const name = asString(req.body.name, "Full name", { max: 80 });
    const password = asString(req.body.password, "Password", { min: 6, max: 200 });
    const role = asEnum(req.body.role ?? "MEMBER", "Role", ["MEMBER", "LEADER"]);
    const email = asEmail(req.body.email);
    const contact = optionalString(req.body.contact, "Contact", { max: 40 });
    const monthlyIncome = asNumber(req.body.monthlyIncome ?? 0, "Monthly income", { min: 0 });

    const existing = await prisma.user.findUnique({ where: { name } });
    if (existing) throw badRequest("That name is already registered. Try logging in.");

    const user = await prisma.user.create({
      data: { name, email, contact, monthlyIncome, role, passwordHash: await hashPassword(password) },
    });

    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  })
);

// POST /api/auth/login  { name, password } -> { token, user }
router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const name = asString(req.body.name, "Name", { max: 80 });
    const password = asString(req.body.password, "Password", { max: 200 });

    const user = await prisma.user.findUnique({ where: { name } });
    if (!user || !(await verifyPassword(password, user.passwordHash)))
      throw unauthorized("Incorrect name or password.");

    res.json({ token: signToken(user), user: publicUser(user) });
  })
);

// GET /api/auth/me -> { user }
router.get(
  "/me",
  authRequired,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.auth.id } });
    if (!user) throw unauthorized("Account not found.");
    res.json({ user: publicUser(user) });
  })
);

export default router;
