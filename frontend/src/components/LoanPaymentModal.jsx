"use client";
import { useEffect, useState } from "react";
import { Field } from "@/components/feature";
import { Modal } from "@/components/ui";
import { useToast } from "@/context/ToastContext";
import { post, ksh } from "@/lib/api";

export default function LoanPaymentModal({ open, onClose, loan, phone: initialPhone, onDone }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(initialPhone || "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setAmount("");
      setPhone(initialPhone || "");
    }
  }, [open, loan?.id, initialPhone]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await post(`/loans/${loan.id}/pay`, { amount: Number(amount), phone: phone.trim() });
      toast.ok("Your M-Pesa loan repayment prompt has been sent.");
      setAmount("");
      onClose();
      await onDone();
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open && Boolean(loan)} onClose={onClose} title="Repay loan">
      {loan && (
        <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
          <p className="tiny">Outstanding balance: <b>{ksh(loan.outstanding)}</b></p>
          {loan.paymentPending && <p className="tiny">A payment prompt is already pending for this loan.</p>}
          <Field label="Payment amount (KES)" hint="Partial payments are allowed. The amount cannot exceed the available balance.">
            <input
              className="input mono"
              type="number"
              min="1"
              max={loan.availableForPayment}
              step="1"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </Field>
          <Field label="M-Pesa phone number">
            <input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="2547XXXXXXXX" required />
          </Field>
          <button className="btn btn--green btn--block" disabled={busy || loan.paymentPending || loan.availableForPayment <= 0}>
            {busy ? "Sending prompt…" : "Pay loan"}
          </button>
        </form>
      )}
    </Modal>
  );
}
