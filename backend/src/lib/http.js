// Small HTTP helpers shared by every route.

// A thrown ApiError carries an HTTP status; the error handler turns it into
// the `{ message }` shape the frontend expects (see src/lib/api.js on the
// client, which reads `data.message`).
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}

// Common shortcuts.
export const badRequest = (m) => new ApiError(400, m);
export const unauthorized = (m = "Not authenticated.") => new ApiError(401, m);
export const forbidden = (m = "You do not have access to that.") => new ApiError(403, m);
export const notFound = (m = "Not found.") => new ApiError(404, m);
export const conflict = (m) => new ApiError(409, m);

// Wrap an async route handler so rejected promises reach Express' error
// middleware instead of hanging the request.
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
