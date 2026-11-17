import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

const ROUNDS = 10;

export const hashPassword = (plain) => bcrypt.hash(plain, ROUNDS);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

// Token payload is intentionally tiny: id + role. Everything else is looked up
// from the database when a route needs it.
export function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, config.jwt.secret, {
    expiresIn: config.jwt.expiresIn,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwt.secret);
}

// The single source of truth for what a serialized user looks like on the
// wire. The frontend reads user.role for routing and name/email/contact/
// monthlyIncome in Settings.
export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email || "",
    contact: u.contact || "",
    monthlyIncome: u.monthlyIncome ?? 0,
    role: u.role,
    preferences: {
      sms: u.prefSms,
      email: u.prefEmail,
      reminders: u.prefReminders,
    },
    createdAt: u.createdAt,
  };
}
