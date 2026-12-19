"use client";
import { useEffect, useState } from "react";
import { CreditCard, Wallet } from "lucide-react";
import { Field, useAsync } from "@/components/feature";
import { Badge, Empty, Loading, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { get, post, ksh } from "@/lib/api";

const TYPES = [
  ["CHAMA", "Chama contribution"],
  ["SAVINGS", "Savings"],
  ["MERRY_GO_ROUND", "Merry-go-round contribution"],
  ["FINE", "Fine payment"],
  ["LOAN", "Loan repayment"],
];

export default function PaymentsView({ groupId, initialArea = "CHAMA", isLeader = false }) {
  const { user } = useAuth();
  const toast = useToast();
  const [area, setArea] = useState(initialArea);
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(user?.contact || "");
  const [fineId, setFineId] = useState("");
  const [loanId, setLoanId] = useState("");
  const [cashMemberId, setCashMemberId] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashCategory, setCashCategory] = useState("CHAMA");
  const [cashType, setCashType] = useState("CONTRIBUTION");
  const [cashLoanId, setCashLoanId] = useState("");
  const [cashFineId, setCashFineId] = useState("");
  const [cashSavingsType, setCashSavingsType] = useState("GENERAL");
  const [cashTargetId, setCashTargetId] = useState("");
  const [cashReceived, setCashReceived] = useState(false);
  const [targetReason, setTargetReason] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [cashBusy, setCashBusy] = useState(false);
  const [targetBusy, setTargetBusy] = useState(false);

  useEffect(() => {
    const requestedArea = new URLSearchParams(window.location.search).get("area");
    if (TYPES.some(([key]) => key === requestedArea)) setArea(requestedArea);
  }, []);

  const { data: finesData, loading: finesLoading, error: finesError, reload: reloadFines } = useAsync(
    () => (groupId ? get(`/fines/mine?groupId=${groupId}`) : Promise.resolve({ fines: [] })),
    [groupId]
  );
  const { data: loansData, loading: loansLoading, error: loansError, reload: reloadLoans } = useAsync(
    () => (groupId ? get(`/loans?groupId=${groupId}`) : Promise.resolve({ loans: [] })),
    [groupId]
  );
  const { data: membersData, loading: membersLoading, error: membersError } = useAsync(
    () => (groupId && isLeader ? get(`/groups/${groupId}/members`) : Promise.resolve({ members: [] })),
    [groupId, isLeader]
  );
  const { data: targetsData, loading: targetsLoading, error: targetsError, reload: reloadTargets } = useAsync(
    () => (groupId && isLeader ? get(`/savings/targets?groupId=${groupId}`) : Promise.resolve({ targets: [] })),
    [groupId, isLeader]
  );
  const { data: groupFinesData, loading: groupFinesLoading, error: groupFinesError, reload: reloadGroupFines } = useAsync(
    () => (groupId && isLeader ? get(`/fines?groupId=${groupId}`) : Promise.resolve({ fines: [] })),
    [groupId, isLeader]
  );

  if (!groupId) return <Empty>Join or select a group before making a payment.</Empty>;
  if (finesLoading || loansLoading || (isLeader && (membersLoading || targetsLoading || groupFinesLoading))) return <Loading />;
  if (finesError || loansError || (isLeader && (membersError || targetsError || groupFinesError))) return <Empty>{finesError || loansError || membersError || targetsError || groupFinesError}</Empty>;

  const unpaidFines = (finesData?.fines || []).filter((fine) => fine.status === "UNPAID");
  const payableLoans = (loansData?.loans || []).filter((loan) => loan.mine && loan.status === "APPROVED" && loan.outstanding > 0);
  const selectedFine = unpaidFines.find((fine) => String(fine.id) === fineId);
  const selectedLoan = payableLoans.find((loan) => String(loan.id) === loanId);
  const activeMembers = membersData?.members || [];
  const unpaidGroupFines = (groupFinesData?.fines || []).filter((fine) => fine.status === "UNPAID");
  const activeTargets = (targetsData?.targets || []).filter((target) => String(target.membershipId) === cashMemberId);
  const memberFines = unpaidGroupFines.filter((fine) => String(fine.membershipId) === cashMemberId);
  const memberLoans = (loansData?.loans || []).filter((loan) =>
    String(loan.membershipId) === cashMemberId && loan.status === "APPROVED" && loan.outstanding > 0
  );
  const selectedCashLoan = memberLoans.find((loan) => String(loan.id) === cashLoanId);
  const selectedCashFine = memberFines.find((fine) => String(fine.id) === cashFineId);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      if (area === "FINE") {
        if (!fineId) throw new Error("Choose a fine to pay.");
        await post(`/fines/${fineId}/pay`, { phone: phone.trim() });
        toast.ok("Your M-Pesa fine payment prompt has been sent.");
      } else if (area === "LOAN") {
        if (!selectedLoan) throw new Error("Choose an approved loan to repay.");
        await post(`/loans/${selectedLoan.id}/pay`, { amount: Number(amount), phone: phone.trim() });
        toast.ok("Your M-Pesa loan repayment prompt has been sent.");
      } else {
        await post("/contributions", { groupId, amount: Number(amount), phone: phone.trim(), category: area });
        toast.ok("Your M-Pesa prompt has been sent for the selected payment area.");
      }
      setAmount("");
      await Promise.all([reloadFines(), reloadLoans()]);
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCash(event) {
    event.preventDefault();
    setCashBusy(true);
    try {
      if (cashType === "FINE_PAYMENT") {
        if (!selectedCashFine) throw new Error("Choose an unpaid fine for this member.");
        await post(`/fines/${selectedCashFine.id}/pay/cash`, { amount: Number(cashAmount), cashReceived });
        toast.ok("Cash fine payment recorded.");
      } else if (cashType === "LOAN_REPAYMENT") {
        if (!selectedCashLoan) throw new Error("Choose an approved loan with an outstanding balance.");
        await post(`/loans/${selectedCashLoan.id}/pay/cash`, { amount: Number(cashAmount), cashReceived });
        toast.ok("Cash loan repayment recorded.");
      } else {
        await post("/contributions/cash", {
          groupId,
          membershipId: Number(cashMemberId),
          amount: Number(cashAmount),
          category: cashCategory,
          savingsType: cashCategory === "SAVINGS" ? cashSavingsType : "GENERAL",
          ...(cashCategory === "SAVINGS" && cashSavingsType === "TARGET"
            ? { targetSavingsId: Number(cashTargetId) }
            : {}),
          cashReceived,
        });
        toast.ok("Cash contribution recorded and included in group reports.");
      }
      setCashMemberId("");
      setCashAmount("");
      setCashReceived(false);
      setCashTargetId("");
      setCashLoanId("");
      setCashFineId("");
      await Promise.all([reloadLoans(), reloadGroupFines()]);
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setCashBusy(false);
    }
  }

  async function createMemberTarget(event) {
    event.preventDefault();
    setTargetBusy(true);
    try {
      const { target } = await post("/savings/targets/member", {
        groupId,
        membershipId: Number(cashMemberId),
        reason: targetReason.trim(),
        targetAmount: Number(targetAmount),
        targetDate,
      });
      await reloadTargets();
      setCashCategory("SAVINGS");
      setCashSavingsType("TARGET");
      setCashTargetId(String(target.id));
      setTargetReason("");
      setTargetAmount("");
      setTargetDate("");
      toast.ok("Target savings plan created for the member.");
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setTargetBusy(false);
    }
  }

  const requiresSelection = area === "FINE" || area === "LOAN";
  const disabled = busy
    || (requiresSelection && !(area === "FINE" ? selectedFine : selectedLoan))
    || (area === "FINE" && selectedFine?.paymentPending)
    || (area === "LOAN" && (!amount || Number(amount) > selectedLoan?.availableForPayment))
    || (!requiresSelection && (!amount || Number(amount) < 1));

  return (
    <>
    <Section title="Make a payment" icon={<CreditCard size={18} className="muted" />}>
      <form onSubmit={submit} className="stack" style={{ "--s": "16px", maxWidth: 520 }}>
        <Field label="Payment area" hint="The selected area is included in your M-Pesa prompt and payment report.">
          <select className="select" value={area} onChange={(event) => { setArea(event.target.value); setAmount(""); }}>
            {TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>

        {area === "FINE" && (
          unpaidFines.length === 0 ? <Empty>You have no unpaid fines.</Empty> : (
            <Field label="Fine">
              <select className="select" value={fineId} onChange={(event) => setFineId(event.target.value)} required>
                <option value="">Select a fine</option>
                {unpaidFines.map((fine) => (
                  <option key={fine.id} value={fine.id}>
                    {fine.reason || "Fine"} — {ksh(fine.amount)}{fine.paymentPending ? " (prompt pending)" : ""}
                  </option>
                ))}
              </select>
              {selectedFine && <div className="field__hint">Full fine balance: {ksh(selectedFine.amount)}</div>}
            </Field>
          )
        )}

        {area === "LOAN" && (
          payableLoans.length === 0 ? <Empty>You have no approved loans with an outstanding balance.</Empty> : (
            <>
              <Field label="Approved loan">
                <select className="select" value={loanId} onChange={(event) => { setLoanId(event.target.value); setAmount(""); }} required>
                  <option value="">Select a loan</option>
                  {payableLoans.map((loan) => (
                    <option key={loan.id} value={loan.id}>
                      {loan.purpose || `Loan #${loan.id}`} — balance {ksh(loan.outstanding)}
                      {loan.paymentPending ? " (prompt pending)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              {selectedLoan && (
                <Field label="Payment amount (KES)" hint={`Outstanding: ${ksh(selectedLoan.outstanding)}. You can make a partial payment.`}>
                  <input
                    className="input mono"
                    type="number"
                    min="1"
                    max={selectedLoan.availableForPayment}
                    step="1"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    required
                    disabled={selectedLoan.paymentPending || selectedLoan.availableForPayment <= 0}
                  />
                </Field>
              )}
            </>
          )
        )}

        {!requiresSelection && (
          <Field label="Amount (KES)">
            <input className="input mono" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </Field>
        )}

        <Field label="M-Pesa phone number">
          <input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="2547XXXXXXXX" required />
        </Field>

        <button className="btn btn--green" disabled={disabled}>
          <Wallet size={17} /> {busy ? "Sending prompt…" : "Send M-Pesa prompt"}
        </button>
      </form>

      {area === "LOAN" && payableLoans.length > 0 && (
        <div className="tiny" style={{ marginTop: 16 }}>
          Loan balances include confirmed repayments. A pending M-Pesa prompt reserves the amount until the callback confirms or fails.
        </div>
      )}
    </Section>
    {isLeader && (
        <Section title="Record cash received" icon={<Wallet size={18} className="muted" />}>
          <p className="tiny" style={{ marginBottom: 14 }}>
            Record a member’s contribution only after you have physically received their cash. This is recorded as paid and appears in reports as Cash.
          </p>
          {activeMembers.length === 0 ? <Empty>No active members to record a payment for.</Empty> : (
            <form onSubmit={submitCash} className="stack" style={{ "--s": "16px", maxWidth: 520 }}>
              <Field label="Member">
                <select className="select" value={cashMemberId} onChange={(event) => { setCashMemberId(event.target.value); setCashTargetId(""); setCashFineId(""); }}>
                  <option value="">Select a member</option>
                  {activeMembers.map((member) => (
                    <option key={member.id} value={member.id}>{member.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Cash payment type">
                <select className="select" value={cashType} onChange={(event) => { setCashType(event.target.value); setCashLoanId(""); setCashFineId(""); setCashAmount(""); }}>
                  <option value="CONTRIBUTION">Contribution or savings</option>
                  <option value="LOAN_REPAYMENT">Loan repayment</option>
                  <option value="FINE_PAYMENT">Fine payment</option>
                </select>
              </Field>
              {cashType === "FINE_PAYMENT" ? (
                <Field label="Unpaid member fine">
                  <select
                    className="select"
                    value={cashFineId}
                    onChange={(event) => {
                      const fine = memberFines.find((item) => String(item.id) === event.target.value);
                      setCashFineId(event.target.value);
                      setCashAmount(fine ? String(Math.ceil(fine.amount)) : "");
                    }}
                    required
                  >
                    <option value="">Select an unpaid fine</option>
                    {memberFines.map((fine) => (
                      <option key={fine.id} value={fine.id}>
                        {fine.reason || `Fine #${fine.id}`} · {ksh(fine.amount)}{fine.paymentPending ? " · M-Pesa pending" : ""}
                      </option>
                    ))}
                  </select>
                  {selectedCashFine?.paymentPending && (
                    <div className="field__hint">An M-Pesa payment is pending; cash cannot be recorded until it completes or fails.</div>
                  )}
                  {cashMemberId && memberFines.length === 0 && (
                    <div className="field__hint">This member has no unpaid fines.</div>
                  )}
                </Field>
              ) : cashType === "LOAN_REPAYMENT" ? (
                <Field label="Approved loan">
                  <select className="select" value={cashLoanId} onChange={(event) => setCashLoanId(event.target.value)} required>
                    <option value="">Select an outstanding loan</option>
                    {memberLoans.map((loan) => (
                      <option key={loan.id} value={loan.id}>
                        {loan.purpose || `Loan #${loan.id}`} · balance {ksh(loan.outstanding)}
                      </option>
                    ))}
                  </select>
                  {selectedCashLoan?.paymentPending && (
                    <div className="field__hint">A M-Pesa repayment is pending; cash cannot be recorded until it completes or fails.</div>
                  )}
                </Field>
              ) : (
                <>
              <Field label="Payment area">
                <select className="select" value={cashCategory} onChange={(event) => { setCashCategory(event.target.value); setCashSavingsType("GENERAL"); setCashTargetId(""); }}>
                  <option value="CHAMA">Chama contribution</option>
                  <option value="SAVINGS">Savings</option>
                  <option value="MERRY_GO_ROUND">Merry-go-round contribution</option>
                </select>
              </Field>
              {cashCategory === "SAVINGS" && (
                <>
                  <Field label="Savings type">
                    <select className="select" value={cashSavingsType} onChange={(event) => { setCashSavingsType(event.target.value); setCashTargetId(""); }}>
                      <option value="GENERAL">General savings</option>
                      <option value="TARGET">Target savings</option>
                    </select>
                  </Field>
                  {cashSavingsType === "TARGET" && (
                    <Field label="Member's target plan">
                      <select className="select" value={cashTargetId} onChange={(event) => setCashTargetId(event.target.value)} required>
                        <option value="">Select a target plan</option>
                        {activeTargets.map((target) => (
                          <option key={target.id} value={target.id}>{target.reason} · goal {ksh(target.targetAmount)}</option>
                        ))}
                      </select>
                    </Field>
                  )}
                </>
              )}
                </>
              )}
              <Field label={cashType === "FINE_PAYMENT" ? "Full fine amount received (KES)" : "Amount received (KES)"}>
                <input
                  className="input mono"
                  type="number"
                  min="1"
                  max={cashType === "LOAN_REPAYMENT" ? selectedCashLoan?.outstanding : undefined}
                  step="1"
                  value={cashAmount}
                  onChange={(event) => setCashAmount(event.target.value)}
                  readOnly={cashType === "FINE_PAYMENT"}
                  required
                />
              </Field>
              <label className="row" style={{ gap: 9, alignItems: "flex-start" }}>
                <input type="checkbox" checked={cashReceived} onChange={(event) => setCashReceived(event.target.checked)} required />
                <span>I confirm I have received this cash from the member.</span>
              </label>
              <button className="btn btn--green" disabled={
                cashBusy || !cashMemberId || !cashAmount || Number(cashAmount) < 1 || !cashReceived
                || (cashType === "FINE_PAYMENT" && (!selectedCashFine || selectedCashFine.paymentPending || Number(cashAmount) !== Math.ceil(selectedCashFine.amount)))
                || (cashType === "LOAN_REPAYMENT" && (!selectedCashLoan || selectedCashLoan.paymentPending || Number(cashAmount) > selectedCashLoan.outstanding))
                || (cashType === "CONTRIBUTION" && cashCategory === "SAVINGS" && cashSavingsType === "TARGET" && !cashTargetId)
              }>
                <Wallet size={17} /> {cashBusy ? "Recording cash…" : cashType === "LOAN_REPAYMENT" ? "Record cash loan repayment" : cashType === "FINE_PAYMENT" ? "Record cash fine payment" : "Record cash payment"}
              </button>
            </form>
          )}
          {cashMemberId && (
            <form onSubmit={createMemberTarget} className="stack" style={{ "--s": "16px", maxWidth: 520, marginTop: 24 }}>
              <h3>Create a target plan for {activeMembers.find((member) => String(member.id) === cashMemberId)?.name}</h3>
              <Field label="Target reason">
                <input className="input" value={targetReason} onChange={(event) => setTargetReason(event.target.value)} maxLength={200} placeholder="e.g. School fees" required />
              </Field>
              <div className="field-2">
                <Field label="Goal amount (KES)">
                  <input className="input mono" type="number" min="1" step="1" value={targetAmount} onChange={(event) => setTargetAmount(event.target.value)} required />
                </Field>
                <Field label="Target date">
                  <input className="input" type="date" min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} value={targetDate} onChange={(event) => setTargetDate(event.target.value)} required />
                </Field>
              </div>
              <button className="btn btn--ghost" disabled={targetBusy}>
                {targetBusy ? "Creating target…" : "Create target savings plan"}
              </button>
            </form>
          )}
        </Section>
      )}
    </>
  );
}
