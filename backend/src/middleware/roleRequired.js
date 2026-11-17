import { forbidden } from "../lib/http.js";

// Coarse, account-level role gate. Precise, group-scoped checks (is this user
// the leader of THIS group?) live in src/lib/guards.js and run inside handlers.
export const roleRequired = (...roles) => (req, _res, next) => {
  if (!req.auth || !roles.includes(req.auth.role))
    return next(forbidden("This action is for group leaders."));
  next();
};
