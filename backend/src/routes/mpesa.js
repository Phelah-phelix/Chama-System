import { Router } from "express";
import { prisma } from "../db.js";
import { parseCallback } from "../services/mpesa.js";
import { notify } from "../services/sms.js";

const router = Router();

// POST /api/mpesa/callback
// Safaricom Daraja calls this after an STK push. It is PUBLIC (no JWT) and must
// ALWAYS answer 200 with { ResultCode, ResultDesc } or Daraja keeps retrying.
// We match the pending contribution by its stored CheckoutRequestID, then mark
// it PAID (storing the receipt) or FAILED, and SMS the member on success.
router.post("/callback", async (req, res) => {
  try {
    const result = parseCallback(req.body);
    if (result?.checkoutId) {
      const contribution = await prisma.contribution.findFirst({
        where: { mpesaCheckoutId: result.checkoutId },
        include: { membership: { include: { user: true } }, group: true },
      });

      if (contribution && contribution.status === "PENDING") {
        if (result.success) {
          await prisma.contribution.update({
            where: { id: contribution.id },
            data: { status: "PAID", mpesaReceipt: result.receipt || undefined },
          });
          const contact = contribution.membership?.user?.contact;
          if (contact) {
            const ref = result.receipt ? ` Ref ${result.receipt}.` : "";
            notify(
              contact,
              `PAMOJA: Contribution of KES ${contribution.amount} to "${contribution.group.name}" received.${ref}`
            );
          }
        } else {
          await prisma.contribution.update({
            where: { id: contribution.id },
            data: { status: "FAILED" },
          });
        }
      } else if (!contribution) {
        const fine = await prisma.fine.findFirst({
          where: { mpesaCheckoutId: result.checkoutId },
          include: { membership: { include: { user: true } }, group: true },
        });
        if (fine && fine.status === "UNPAID") {
          if (result.success) {
            await prisma.fine.update({
              where: { id: fine.id },
              data: {
                status: "PAID",
                amount: result.amount ? Number(result.amount) : fine.amount,
                mpesaReceipt: result.receipt || undefined,
                paidAt: new Date(),
              },
            });
            if (fine.membership?.user?.contact) {
              notify(fine.membership.user.contact, `PAMOJA: Your fine payment of KES ${result.amount || fine.amount} to "${fine.group.name}" was received.${result.receipt ? ` Ref ${result.receipt}.` : ""}`);
            }
          } else {
            await prisma.fine.update({ where: { id: fine.id }, data: { mpesaCheckoutId: null } });
            if (fine.membership?.user?.contact) {
              notify(fine.membership.user.contact, `PAMOJA: Your fine payment prompt for "${fine.group.name}" was not completed. You can try again from the Fines tab.`);
            }
          }
        } else {
          console.warn(`[mpesa] callback for unknown CheckoutRequestID ${result.checkoutId}`);
        }
      }
    } else {
      console.warn("[mpesa] callback body was not a recognised STK callback");
    }
  } catch (e) {
    // Never surface an error to Daraja — just log and acknowledge.
    console.error("[mpesa] callback processing error:", e.message);
  }

  res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
});

export default router;
