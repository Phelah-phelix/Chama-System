"use client";
import { useState } from "react";
import { HandCoins, Plus, TrendingUp } from "lucide-react";
import { PageHead, useAsync, Field } from "@/components/feature";
import { Section, Loading, Empty, Badge, Stat, RiskBadge, Modal, useModal } from "@/components/ui";
import { useGroup } from "@/context/GroupContext";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { get, post, ksh } from "@/lib/api";
import LoanPaymentModal from "@/components/LoanPaymentModal";

export default function MemberLoanPage() {
  const { group } = useGroup();
  const { user } = useAuth();
  const modal = useModal();
  const [repaymentLoan, setRepaymentLoan] = useState(null);
  const key = group?.id;
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/loans?groupId=${key}`) : Promise.resolve({ loans: [] })), [key]
  );
  const loans = data?.loans || [];
  const mine = loans.filter((l) => l.mine);
  const myActive = mine.filter((l) => l.status === "APPROVED").reduce((s, l) => s + l.outstanding, 0);
  const locked = group?.membershipStatus === "PENDING";

  return (
    <div className="reveal">
      <PageHead base="/member" baseLabel="Dashboard" title="Loans"
        subtitle="Request a loan from the group pool and track requests. Each one gets an AI default-risk score for the leader."
        action={<button className="btn btn--green" disabled={locked} onClick={() => modal.show()}><Plus size={18} /> Request loan</button>} />

      {loading ? <Loading /> : (
        <>
          <div className="stat-row">
            <Stat label="My active loan" value={ksh(myActive)} foot={`${mine.length} request(s)`} />
            <Stat label="Group loans outstanding" value={ksh(loans.filter((l) => l.status === "APPROVED").reduce((s, l) => s + l.outstanding, 0))} foot="after repayments" />
            <Stat label="Pending review" value={loans.filter((l) => l.status === "PENDING").length} foot="awaiting leader" />
          </div>

          <Section title="My loan requests" icon={<HandCoins size={18} className="muted" />} style={{ marginBottom: 20 }}>
            {mine.length === 0 ? <Empty>You have no loan requests. Tap “Request loan” to apply.</Empty> : (
              <table className="table">
                <thead><tr><th>Loan</th><th>Outstanding</th><th>Term</th><th>Purpose</th><th>AI risk</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {mine.map((l) => (
                    <tr key={l.id}>
                      <td className="mono">{ksh(l.amount)}</td>
                      <td className="mono">{ksh(l.outstanding)}</td>
                      <td>{l.termMonths} mo</td>
                      <td>{l.purpose}</td>
                      <td><RiskBadge score={l.riskScore} band={l.riskBand} /></td>
                      <td>
                        <Badge kind={l.status === "APPROVED" ? (l.outstanding > 0 ? "ok" : "info") : l.status === "PENDING" ? "warn" : l.status === "REJECTED" ? "bad" : "info"}>{l.status === "APPROVED" && l.outstanding <= 0 ? "REPAID" : l.status}</Badge>
                        {l.decisionReason && <div className="tiny">{l.decisionReason}</div>}
                      </td>
                      <td>
                        {l.status === "APPROVED" && l.outstanding > 0 && (
                          <button
                            className="btn btn--green btn--sm"
                            disabled={l.paymentPending || l.availableForPayment <= 0}
                            onClick={() => setRepaymentLoan(l)}
                          >
                            {l.paymentPending ? "Prompt pending" : "Pay loan"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="All group loans" icon={<TrendingUp size={18} className="muted" />}>
            {loans.length === 0 ? <Empty>No loans requested in the group yet.</Empty> : (
              <table className="table">
                <thead><tr><th>Member</th><th>Amount</th><th>Outstanding</th><th>Term</th><th>Status</th><th>Requested</th></tr></thead>
                <tbody>
                  {loans.map((l) => (
                    <tr key={l.id}>
                      <td><b>{l.mine ? "You" : l.memberName}</b></td>
                      <td className="mono">{ksh(l.amount)}</td>
                      <td className="mono">{ksh(l.outstanding)}</td>
                      <td>{l.termMonths} mo</td>
                      <td><Badge kind={l.status === "APPROVED" ? (l.outstanding > 0 ? "ok" : "info") : l.status === "PENDING" ? "warn" : l.status === "REJECTED" ? "bad" : "info"}>{l.status === "APPROVED" && l.outstanding <= 0 ? "REPAID" : l.status}</Badge></td>
                      <td>{fmt(l.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}

      <RequestLoanModal m={modal} group={group} onDone={reload} />
      <LoanPaymentModal
        open={Boolean(repaymentLoan)}
        onClose={() => setRepaymentLoan(null)}
        loan={repaymentLoan}
        phone={user?.contact}
        onDone={reload}
      />
    </div>
  );
}

function RequestLoanModal({ m, group, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: "", termMonths: "6", purpose: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setResult(null);
    try {
      const { loan } = await post("/loans", {
        groupId: group.id, amount: Number(f.amount), termMonths: Number(f.termMonths), purpose: f.purpose.trim(),
      });
      setResult(loan);
      toast.ok(loan.status === "REJECTED" ? "The application was automatically declined." : "Loan request submitted for leader review.");
      setF({ amount: "", termMonths: "6", purpose: "" }); onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal open={m.open} onClose={() => { m.close(); setResult(null); }} title="Request a loan">
      {result ? (
        <div className="stack center" style={{ "--s": "14px" }}>
          <RiskBadge score={result.riskScore} band={result.riskBand} />
          <Badge kind={result.status === "REJECTED" ? "bad" : "warn"}>{result.status}</Badge>
          <p>{result.decisionReason || `Your request for ${ksh(result.amount)} over ${result.termMonths} months has been submitted for leader review.`}</p>
          {result.anomalyFlag && <p className="tiny">Anomaly screening: {result.anomalyReason}</p>}
          <button className="btn" onClick={() => { m.close(); setResult(null); }}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
          <p className="tiny muted">Eligibility: active membership, paid contributions of at least one-third of the request, enough available group funds, and no pending loan. High-risk applications are automatically declined.</p>
          <Field label="Amount (KES)"><input className="input mono" type="number" min="1" value={f.amount} onChange={set("amount")} required /></Field>
          <Field label="Repayment term">
            <select className="select" value={f.termMonths} onChange={set("termMonths")}>
              {[3, 6, 9, 12, 18, 24].map((n) => <option key={n} value={n}>{n} months</option>)}
            </select>
          </Field>
          <Field label="Purpose"><input className="input" value={f.purpose} onChange={set("purpose")} placeholder="e.g. School fees, farm inputs" required /></Field>
          <button className="btn btn--green btn--block" disabled={busy}>{busy ? "Scoring with AI…" : "Submit request"}</button>
        </form>
      )}
    </Modal>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short" }) : "—");
