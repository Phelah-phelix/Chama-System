import { Router } from "express";
import { prisma } from "../db.js";
import { asyncHandler } from "../lib/http.js";

const router = Router();

router.get(
  "/contributions/summary",
  asyncHandler(async (_req, res) => {
    const total = await prisma.contribution.aggregate({
      _sum: { amount: true },
      where: { method: "MPESA", status: "PAID" },
    });

    res.json({ total: total._sum.amount || 0 });
  })
);

export default router;
