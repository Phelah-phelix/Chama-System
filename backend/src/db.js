import { PrismaClient } from "@prisma/client";

// Reuse a single PrismaClient across hot reloads in development so we don't
// exhaust the Prisma connection pool with `node --watch`.
const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__pamojaPrisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === "production" ? ["warn", "error"] : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__pamojaPrisma = prisma;
}
