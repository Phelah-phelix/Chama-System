"use client";
import { useEffect, useState } from "react";
import { HandCoins, ShieldAlert, Check, X, Plus, TrendingUp, Wallet } from "lucide-react";
import { PageHead, useAsync, useGroupPicker, Field } from "@/components/feature";
import { Section, Loading, Empty, Badge, RiskBadge, Modal, useModal } from "@/components/ui";
import { useToast } from "@/context/ToastContext";
import { get, post, put, ksh } from "@/lib/api";
import PaymentsView from "@/components/PaymentsView";

export default function LeaderLoansPage() {
  const toast = useToast();
  const { group, picker, loading: gl } = useGroupPicker();
  const requestModal = useModal();
  const [paying, setPaying] = useState(false);
  const [loanTermsDraft, setLoanTermsDraft] = useState("");
  const [loanPolicyDraft, setLoanPolicyDraft] = useState({ interestRate: "0", interestIntervalDays: "30", lateFineAmount: "0", lateFineIntervalDays: "1", graceDays: "0" });
  const [savingTerms, setSavingTerms] = useState(false);
  const key = group?.id;
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/loans?groupId=${key}`) : Promise.resolve({ loans: [], anomalies: [] })),
    [key]
  );
  const { data: membersData } = useAsync(
    () => (key ? get(`/groups/${key}/members`) : Promise.resolve({ members: [] })), [key]
  );

  async function decide(id, action) {
    try { await post(`/loans/${id}/${action}`); toast.ok(`Loan ${action}d.`); reload(); }
    catch (e) { toast.bad(e.message); }
  }

  const loans = data?.loans || [];
  const anomalies = data?.anomalies || [];
  const pending = loans.filter((l) => l.status === "PENDING");
  const active = loans.filter((l) => l.status === "APPROVED" && l.outstanding > 0);

  useEffect(() => {
    setLoanTermsDraft(data?.loanTerms || "");
    setLoanPolicyDraft({
      interestRate: String(data?.loanPolicy?.interestRate ?? 0),
      interestIntervalDays: String(data?.loanPolicy?.interestIntervalDays ?? 30),
      lateFineAmount: String(data?.loanPolicy?.lateFineAmount ?? 0),
      lateFineIntervalDays: String(data?.loanPolicy?.lateFineIntervalDays ?? 1),
      graceDays: String(data?.loanPolicy?.graceDays ?? 0),
    });
  }, [key, data?.loanTerms, data?.loanPolicy]);

  async function saveLoanTerms(event) {
    event.preventDefault();
    setSavingTerms(true);
    try {
      await put(`/groups/${group.id}/loan-terms`, {
        loanTerms: loanTermsDraft,
        loanInterestRate: Number(loanPolicyDraft.interestRate),
        loanInterestIntervalDays: Number(loanPolicyDraft.interestIntervalDays),
        loanLateFineAmount: Number(loanPolicyDraft.lateFineAmount),
        loanLateFineIntervalDays: Number(loanPolicyDraft.lateFineIntervalDays),
        loanGraceDays: Number(loanPolicyDraft.graceDays),
      });
      toast.ok("Group loan terms saved.");
      await reload();
    } catch (error) {
      toast.bad(error.message);
    } finally {
      setSavingTerms(false);
    }
  }

  return (
    <div className="reveal">
      <PageHead base="/leader" baseLabel="Dashboard" title="Loans"
        subtitle="Review anomalies, approve or decline requests, and track every loan — each scored for default risk by AI."
        action={group && (
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn--ghost" onClick={() => setPaying((visible) => !visible)}><Wallet size={17} /> {paying ? "Close payment" : "Pay my loan"}</button>
            <button className="btn" disabled={gl || loading} onClick={() => requestModal.show()}><Plus size={18} /> Request a loan</button>
          </div>
        )} />
      {picker}
      {paying && group && <PaymentsView groupId={group.id} initialArea="LOAN" isLeader />}

      {gl || loading ? <Loading /> : !group ? null : (
        <>
          <Section title="Group loan terms and conditions" icon={<HandCoins size={18} className="muted" />} style={{ marginBottom: 20 }}>
            <form onSubmit={saveLoanTerms} className="stack" style={{ "--s": "12px" }}>
              <Field label="Terms shown to members before applying (max 2,000 characters)">
                <textarea className="textarea" maxLength={2000} value={loanTermsDraft} onChange={(event) => setLoanTermsDraft(event.target.value)} required />
              </Field>
              <div className="field-2">
                <Field label="Interest per interval (%)" hint="Simple interest on principal; 0 disables interest.">
                  <input className="input mono" type="number" min="0" max="100" step="0.01" value={loanPolicyDraft.interestRate} onChange={(event) => setLoanPolicyDraft({ ...loanPolicyDraft, interestRate: event.target.value })} required />
                </Field>
                <Field label="Interest interval (days)">
                  <input className="input mono" type="number" min="1" max="365" step="1" value={loanPolicyDraft.interestIntervalDays} onChange={(event) => setLoanPolicyDraft({ ...loanPolicyDraft, interestIntervalDays: event.target.value })} required />
                </Field>
              </div>
              <div className="field-2">
                <Field label="Late fine per interval (KES)" hint="0 disables late fines.">
                  <input className="input mono" type="number" min="0" max="100000" step="1" value={loanPolicyDraft.lateFineAmount} onChange={(event) => setLoanPolicyDraft({ ...loanPolicyDraft, lateFineAmount: event.target.value })} required />
                </Field>
                <Field label="Late fine interval (days)">
                  <input className="input mono" type="number" min="1" max="365" step="1" value={loanPolicyDraft.lateFineIntervalDays} onChange={(event) => setLoanPolicyDraft({ ...loanPolicyDraft, lateFineIntervalDays: event.target.value })} required />
                </Field>
              </div>
              <Field label="Grace period after due date (days)">
                <input className="input mono" type="number" min="0" max="365" step="1" value={loanPolicyDraft.graceDays} onChange={(event) => setLoanPolicyDraft({ ...loanPolicyDraft, graceDays: event.target.value })} required />
              </Field>
              <button className="btn btn--green" disabled={savingTerms}>
                {savingTerms ? "Saving terms…" : "Save group loan terms"}
              </button>
            </form>
          </Section>
          <div className="stat-row">
            <div className="stat"><div className="stat__label">Pending review</div><div className="stat__value">{pending.length}</div></div>
            <div className="stat"><div className="stat__label">Outstanding loans</div><div className="stat__value">{ksh(active.reduce((s, l) => s + l.outstanding, 0))}</div></div>
            <div className="stat"><div className="stat__label">Available group pool</div><div className="stat__value">{ksh(data?.availablePoolBalance)}</div></div>
            <div className="stat"><div className="stat__label">Anomalies</div><div className="stat__value" style={{ color: anomalies.length ? "var(--spark-700)" : undefined }}>{anomalies.length}</div></div>
          </div>

          {/* anomalies */}
          <Section title="Flagged anomalies" icon={<ShieldAlert size={18} className="muted" />}
            style={{ marginBottom: 20, borderLeft: "4px solid var(--spark)" }}>
            {anomalies.length === 0 ? <Empty>No anomalies detected. Everything looks healthy.</Empty> : anomalies.map((a) => (
              <div className="list-row" key={a.id}>
                <div>
                  <b>{a.memberName}</b> · <span className="mono">{ksh(a.amount)}</span>
                  <div className="tiny">{a.reason}</div>
                </div>
                <Badge kind="bad">score {a.score?.toFixed?.(2) ?? a.score}</Badge>
              </div>
            ))}
          </Section>

          {/* pending */}
          <Section title={`Awaiting approval (${pending.length})`} icon={<HandCoins size={18} className="muted" />} style={{ marginBottom: 20 }}>
            {pending.length === 0 ? <Empty>No loan requests waiting.</Empty> : (
              <table className="table">
                <thead><tr><th>Member</th><th>Guarantor</th><th>Amount</th><th>Term</th><th>Purpose</th><th>AI risk</th><th></th></tr></thead>
                <tbody>
                  {pending.map((l) => (
                    <tr key={l.id}>
                      <td><b>{l.memberName}</b></td>
                      <td>{l.guarantorName || "Not selected"}<div className="tiny">{l.guarantorConsentStatus === "ACCEPTED" ? "Consent received" : "Awaiting consent"}</div></td>
                      <td className="mono">{ksh(l.amount)}</td>
                      <td>{l.termMonths} mo</td>
                      <td>{l.purpose}</td>
                      <td><RiskBadge score={l.riskScore} band={l.riskBand} /></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button className="btn btn--green btn--sm" disabled={l.guarantorConsentStatus !== "ACCEPTED"} title={l.guarantorConsentStatus !== "ACCEPTED" ? "Wait for guarantor consent" : "Approve loan"} onClick={() => decide(l.id, "approve")}><Check size={14} /></button>
                          <button className="btn btn--ghost btn--sm" onClick={() => decide(l.id, "reject")}><X size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          {/* all loans */}
          <Section title="All loan requests" icon={<TrendingUp size={18} className="muted" />}>
            {loans.length === 0 ? <Empty>No loans requested yet.</Empty> : (
              <table className="table">
                <thead><tr><th>Member</th><th>Amount</th><th>Outstanding</th><th>Term</th><th>AI risk</th><th>Status</th><th>Requested</th></tr></thead>
                <tbody>
                  {loans.map((l) => (
                    <tr key={l.id}>
                      <td><b>{l.memberName}</b><div className="tiny">{l.purpose}</div></td>
                      <td className="mono">{ksh(l.amount)}</td>
                      <td className="mono">{ksh(l.outstanding)}</td>
                      <td>{l.termMonths} mo</td>
                      <td><RiskBadge score={l.riskScore} band={l.riskBand} /></td>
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

      <RequestLoanModal
        m={requestModal}
        group={group}
        members={membersData?.members || []}
        loanTerms={data?.loanTerms}
        loanPolicy={data?.loanPolicy}
        availablePoolBalance={data?.availablePoolBalance || 0}
        onDone={reload}
        toast={toast}
      />
    </div>
  );
}

function RequestLoanModal({ m, group, members, loanTerms, loanPolicy, availablePoolBalance, onDone, toast }) {
  const [f, setF] = useState({ amount: "", termMonths: "6", purpose: "", guarantorMembershipId: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    if (m.open) setAcceptedTerms(false);
  }, [m.open]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setResult(null);
    try {
      const { loan } = await post("/loans", {
        groupId: group.id, amount: Number(f.amount),
        termMonths: Number(f.termMonths), purpose: f.purpose.trim(),
        guarantorMembershipId: Number(f.guarantorMembershipId),
        acceptTerms: acceptedTerms, acceptedTermsText: loanTerms,
      });
      setResult(loan);
      if (loan.status === "REJECTED") toast.bad(loan.decisionReason || "The application was automatically rejected.");
      else toast.ok("Loan request submitted; guarantor consent is required before approval.");
      onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal open={m.open} onClose={() => { m.close(); setResult(null); }} title="Request a loan">
      {result ? (
        <div className="stack center" style={{ "--s": "14px" }}>
          <RiskBadge score={result.riskScore} band={result.riskBand} />
          <p>Your request for <b>{ksh(result.amount)}</b> over {result.termMonths} months has been
             submitted. The AI default-risk score above will guide the leader's decision.</p>
          <button className="btn" onClick={() => { m.close(); setResult(null); }}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
          <Field label="Amount (KES)"><input className="input mono" type="number" min="1" max={availablePoolBalance} value={f.amount} onChange={set("amount")} required /></Field>
          <p className="tiny">Available group pool: <b>{ksh(availablePoolBalance)}</b>. Requests also cannot exceed three times your paid contributions.</p>
          <Field label="Group loan terms and conditions">
            <div className="panel" style={{ whiteSpace: "pre-wrap" }}>{loanTerms || "The group leader has not set loan terms."}</div>
          </Field>
          <Field label="Repayment term">
            <select className="select" value={f.termMonths} onChange={set("termMonths")}>
              {[3, 6, 9, 12, 18, 24].map((n) => <option key={n} value={n}>{n} months</option>)}
            </select>
          </Field>
          <Field label="Purpose"><input className="input" value={f.purpose} onChange={set("purpose")} placeholder="e.g. School fees, farm inputs" required /></Field>
          <Field label="Guarantor">
            <select className="select" value={f.guarantorMembershipId} onChange={set("guarantorMembershipId")} required>
              <option value="">Select an active member</option>
              {members.filter((member) => !member.isMe).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </Field>
          <label className="row" style={{ gap: 9, alignItems: "flex-start" }}>
            <input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
            <span>I have read and agree to the loan terms and charge schedule. I authorize the selected member to act as my guarantor.</span>
          </label>
          <p className="tiny">Interest: {loanPolicy?.interestRate || 0}% every {loanPolicy?.interestIntervalDays || 30} days. Late fine: {ksh(loanPolicy?.lateFineAmount || 0)} every {loanPolicy?.lateFineIntervalDays || 1} day(s) after the due date and {loanPolicy?.graceDays || 0} grace day(s).</p>
          <button className="btn btn--block" disabled={busy || !acceptedTerms || !f.guarantorMembershipId}>{busy ? "Scoring with AI…" : "Submit request"}</button>
        </form>
      )}
    </Modal>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short" }) : "—");
