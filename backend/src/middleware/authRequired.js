import { verifyToken } from "../lib/auth.js";
import { unauthorized } from "../lib/http.js";

// Reads a Bearer token, verifies it, and attaches { id, role } as req.auth.
// The client stores the token under localStorage "pamoja_token" and sends it
// as `Authorization: Bearer <token>` (see frontend src/lib/api.js).
export function authRequired(req, _res, next) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return next(unauthorized("Sign in to continue."));

  try {
    const payload = verifyToken(token);
    req.auth = { id: payload.id, role: payload.role };
    next();
  } catch {
    next(unauthorized("Your session has expired. Please sign in again."));
  }
}
