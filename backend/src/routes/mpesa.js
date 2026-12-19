import { Router } from "express";
import { prisma } from "../db.js";
import { parseCallback } from "../services/mpesa.js";
import { notify } from "../services/sms.js";
import { refreshLoanAccruals } from "../services/loanAccrual.js";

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
            const area = {
              CHAMA: "chama contribution",
              SAVINGS: "savings",
              MERRY_GO_ROUND: "merry-go-round contribution",
            }[contribution.category] || "contribution";
            notify(
              contact,
              `PAMOJA: ${area} payment of KES ${contribution.amount} to "${contribution.group.name}" received.${ref}`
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
                method: "MPESA",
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
        } else if (!fine) {
          const loanPayment = await prisma.loanPayment.findFirst({
            where: { mpesaCheckoutId: result.checkoutId },
            include: { loan: { include: { membership: { include: { user: true } }, group: true } } },
          });
          if (loanPayment && loanPayment.status === "PENDING") {
            if (result.success) {
              const updated = await prisma.loanPayment.update({
                where: { id: loanPayment.id },
                data: {
                  status: "PAID",
                  amount: result.amount ? Number(result.amount) : loanPayment.amount,
                  mpesaReceipt: result.receipt || undefined,
                },
              });
              await refreshLoanAccruals(loanPayment.loan.groupId);
              const contact = loanPayment.loan.membership.user.contact;
              if (contact) {
                notify(
                  contact,
                  `PAMOJA: Loan repayment of KES ${updated.amount} to "${loanPayment.loan.group.name}" received.${result.receipt ? ` Ref ${result.receipt}.` : ""}`
                );
              }
            } else {
              await prisma.loanPayment.update({
                where: { id: loanPayment.id },
                data: { status: "FAILED" },
              });
              const contact = loanPayment.loan.membership.user.contact;
              if (contact) {
                notify(contact, `PAMOJA: Your loan repayment prompt for "${loanPayment.loan.group.name}" was not completed. You can try again from Loans.`);
              }
            }
          } else if (!loanPayment) {
            console.warn(`[mpesa] callback for unknown CheckoutRequestID ${result.checkoutId}`);
          }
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
