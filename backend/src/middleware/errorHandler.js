import { ApiError } from "../lib/http.js";
import { config } from "../config.js";

// Final Express error handler. Always responds with the `{ message }` shape the
// frontend reads (src/lib/api.js: `data.message || data.error`).
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  // Known, deliberate errors carry an HTTP status.
  if (err instanceof ApiError) {
    return res.status(err.status).json({ message: err.message });
  }

  // Prisma unique-constraint violations -> 409 with a friendly message.
  if (err && err.code === "P2002") {
    const field = Array.isArray(err.meta?.target) ? err.meta.target[0] : "value";
    return res.status(409).json({ message: `That ${field} is already taken.` });
  }
  if (err && err.code === "P2025") {
    return res.status(404).json({ message: "Not found." });
  }

  // Anything else is unexpected: log it, hide details from the client.
  console.error("[error]", err);
  const message =
    config.env === "production" ? "Something went wrong. Please try again." : err.message || "Server error.";
  res.status(500).json({ message });
}

// 404 for unmatched API routes (also `{ message }`).
export function notFoundHandler(_req, res) {
  res.status(404).json({ message: "Route not found." });
}
