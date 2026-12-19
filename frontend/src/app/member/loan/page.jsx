"use client";
import { useEffect, useState } from "react";
import { Check, HandCoins, Plus, TrendingUp, X } from "lucide-react";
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
  const toast = useToast();
  const modal = useModal();
  const [repaymentLoan, setRepaymentLoan] = useState(null);
  const key = group?.id;
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/loans?groupId=${key}`) : Promise.resolve({ loans: [] })), [key]
  );
  const { data: membersData } = useAsync(
    () => (key ? get(`/groups/${key}/members`) : Promise.resolve({ members: [] })), [key]
  );
  const loans = data?.loans || [];
  const members = membersData?.members || [];
  const mine = loans.filter((l) => l.mine);
  const guarantorRequests = loans.filter((loan) => loan.isGuarantor && loan.status === "PENDING" && loan.guarantorConsentStatus === "PENDING");
  const myActive = mine.filter((l) => l.status === "APPROVED").reduce((s, l) => s + l.outstanding, 0);
  const locked = group?.membershipStatus === "PENDING";

  async function respondToGuarantee(id, action) {
    try {
      await post(`/loans/${id}/guarantor-consent`, { action });
      toast.ok(action === "accept" ? "Guarantor responsibility accepted." : "Guarantor request declined.");
      await reload();
    } catch (error) {
      toast.bad(error.message);
    }
  }

  return (
    <div className="reveal">
      <PageHead base="/member" baseLabel="Dashboard" title="Loans"
        subtitle="Check your borrowing limit, apply from available group funds, and track each decision."
        action={<button className="btn btn--green" disabled={locked || loading} onClick={() => modal.show()}><Plus size={18} /> Request loan</button>} />

      {loading ? <Loading /> : (
        <>
          <div className="stat-row">
            <Stat label="My active loan" value={ksh(myActive)} foot={`${mine.length} request(s)`} />
            <Stat label="Group loans outstanding" value={ksh(loans.filter((l) => l.status === "APPROVED").reduce((s, l) => s + l.outstanding, 0))} foot="after repayments" />
            <Stat label="Pending review" value={loans.filter((l) => l.status === "PENDING").length} foot="awaiting leader" />
            <Stat label="My maximum request" value={ksh(data?.maximumLoanAmount)} foot="limited by group funds and your paid contributions" />
          </div>

          <Section title="Group fund position" icon={<HandCoins size={18} className="muted" />} style={{ marginBottom: 20 }}>
            <div className="stat-row">
              <Stat label="Chama contributions" value={ksh(data?.groupFunds?.contributions)} foot="paid contributions" />
              <Stat label="Group savings" value={ksh(data?.groupFunds?.savings)} foot="paid savings contributions" />
              <Stat label="Fines collected" value={ksh(data?.groupFunds?.fines)} foot="paid fines" />
              <Stat label="Available to lend" value={ksh(data?.availablePoolBalance)} foot={`group balance ${ksh(data?.groupBalance)} before pending requests`} />
            </div>
          </Section>

          {guarantorRequests.length > 0 && (
            <Section title={`Guarantor consent required (${guarantorRequests.length})`} icon={<HandCoins size={18} className="muted" />} style={{ marginBottom: 20 }}>
              {guarantorRequests.map((loan) => (
                <div className="list-row" key={loan.id}>
                  <div>
                    <b>{loan.memberName}</b> requests your guarantee for {ksh(loan.amount)} over {loan.termMonths} months.
                    <div className="tiny">
                      Interest: {loan.interestRate}% every {loan.interestIntervalDays} days. Late fine: {ksh(loan.lateFineAmount)} every {loan.lateFineIntervalDays} days after the due date and {loan.graceDays} grace day(s).
                    </div>
                    <div className="tiny">If the loan remains unpaid after the grace period, you become responsible for repayment. No savings are automatically withdrawn.</div>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button className="btn btn--green btn--sm" onClick={() => respondToGuarantee(loan.id, "accept")}><Check size={14} /> Accept</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => respondToGuarantee(loan.id, "decline")}><X size={14} /> Decline</button>
                  </div>
                </div>
              ))}
            </Section>
          )}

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
                <thead><tr><th>Member</th><th>Amount</th><th>Outstanding</th><th>Term</th><th>Status</th><th>Requested</th><th></th></tr></thead>
                <tbody>
                  {loans.map((l) => (
                    <tr key={l.id}>
                      <td><b>{l.mine ? "You" : l.memberName}</b></td>
                      <td className="mono">{ksh(l.amount)}</td>
                      <td className="mono">{ksh(l.outstanding)}</td>
                      <td>{l.termMonths} mo</td>
                      <td><Badge kind={l.status === "APPROVED" ? (l.outstanding > 0 ? "ok" : "info") : l.status === "PENDING" ? "warn" : l.status === "REJECTED" ? "bad" : "info"}>{l.status === "APPROVED" && l.outstanding <= 0 ? "REPAID" : l.status}</Badge></td>
                      <td>{fmt(l.createdAt)}</td>
                      <td>{l.isGuarantor && l.guarantorLiableAt && l.outstanding > 0 && (
                        <button className="btn btn--green btn--sm" onClick={() => setRepaymentLoan(l)}>Repay as guarantor</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}

      <RequestLoanModal
        m={modal}
        group={group}
        members={members}
        loanTerms={data?.loanTerms}
        loanPolicy={data?.loanPolicy}
        memberContributionTotal={data?.memberContributionTotal || 0}
        maximumLoanAmount={data?.maximumLoanAmount || 0}
        groupBalance={data?.groupBalance}
        availablePoolBalance={data?.availablePoolBalance || 0}
        onDone={reload}
      />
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

function RequestLoanModal({ m, group, members, loanTerms, loanPolicy, memberContributionTotal, maximumLoanAmount, groupBalance, availablePoolBalance, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: "", termMonths: "6", purpose: "", guarantorMembershipId: "" });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const requestedAmount = Number(f.amount) || 0;
  const exceedsPool = requestedAmount > availablePoolBalance;
  const exceedsMemberLimit = requestedAmount > memberContributionTotal * 3;

  useEffect(() => {
    if (m.open) setAcceptedTerms(false);
  }, [m.open]);

  async function submit(e) {
    e.preventDefault(); setBusy(true); setResult(null);
    try {
      const { loan } = await post("/loans", {
        groupId: group.id, amount: Number(f.amount), termMonths: Number(f.termMonths), purpose: f.purpose.trim(),
        guarantorMembershipId: Number(f.guarantorMembershipId),
        acceptTerms: acceptedTerms, acceptedTermsText: loanTerms,
      });
      setResult(loan);
      if (loan.status === "REJECTED") toast.bad(loan.decisionReason || "The application was automatically rejected.");
      else toast.ok("Loan request submitted for leader review.");
      setF({ amount: "", termMonths: "6", purpose: "", guarantorMembershipId: "" }); onDone();
    } catch (e) { toast.bad(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal open={m.open} onClose={() => { m.close(); setResult(null); }} title="Request a loan">
      {result ? (
        <div className="stack center" style={{ "--s": "14px" }}>
          <RiskBadge score={result.riskScore} band={result.riskBand} />
          <Badge kind={result.status === "REJECTED" ? "bad" : "warn"}>{result.status}</Badge>
          <p>{result.status === "REJECTED"
            ? result.decisionReason || "Your application did not meet the borrowing criteria."
            : `Your request for ${ksh(result.amount)} over ${result.termMonths} months has been submitted for leader review.`}</p>
          {result.anomalyFlag && <p className="tiny">Anomaly screening: {result.anomalyReason}</p>}
          <button className="btn" onClick={() => { m.close(); setResult(null); }}>Done</button>
        </div>
      ) : (
        <form onSubmit={submit} className="stack" style={{ "--s": "16px" }}>
          <div className="panel stack" style={{ "--s": "10px" }}>
            <b>Borrowing criteria</b>
            <p className="tiny">You need an active membership, at least one paid contribution, no other pending request, and agreement to the group terms. Your request must be within both your personal limit and the funds available to lend. High-risk applications are automatically rejected.</p>
            <div className="stat-row">
              <Stat label="Your paid contributions" value={ksh(memberContributionTotal)} foot={`personal limit: ${ksh(memberContributionTotal * 3)}`} />
              <Stat label="Available group funds" value={ksh(availablePoolBalance)} foot={`group balance ${ksh(groupBalance)}`} />
              <Stat label="Maximum eligible request" value={ksh(maximumLoanAmount)} foot="lower of personal limit and available funds" />
            </div>
          </div>
          <Field label="Amount requested (KES)" hint="Requests above your eligibility limit or the available group funds are automatically rejected.">
            <input className="input mono" type="number" min="1" step="1" value={f.amount} onChange={set("amount")} required />
          </Field>
          {requestedAmount > 0 && (exceedsPool || exceedsMemberLimit) && (
            <p className="tiny" role="status" style={{ color: "var(--red, #b42318)" }}>
              {exceedsPool ? `This is above the available group funds of ${ksh(availablePoolBalance)}. ` : ""}
              {exceedsMemberLimit ? `This is above your personal limit of ${ksh(memberContributionTotal * 3)}. ` : ""}
              Submitting will result in an immediate rejection.
            </p>
          )}
          <Field label="Purpose"><input className="input" value={f.purpose} onChange={set("purpose")} placeholder="e.g. School fees, farm inputs" required /></Field>
          <Field label="Repayment term">
            <select className="select" value={f.termMonths} onChange={set("termMonths")}>
              {[3, 6, 9, 12, 18, 24].map((n) => <option key={n} value={n}>{n} months</option>)}
            </select>
          </Field>
          <Field label="Guarantor" hint="Choose an active group member. They must review and consent before the leader can approve the loan.">
            <select className="select" value={f.guarantorMembershipId} onChange={set("guarantorMembershipId")} required>
              <option value="">Select a guarantor</option>
              {members.filter((member) => !member.isMe).map((member) => (
                <option key={member.id} value={member.id}>{member.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Group loan terms and conditions">
            <div className="panel" style={{ whiteSpace: "pre-wrap" }}>{loanTerms || "The group leader has not set loan terms."}</div>
          </Field>
          <div className="panel tiny">
            Interest: <b>{loanPolicy?.interestRate || 0}% every {loanPolicy?.interestIntervalDays || 30} days</b> from approval. Late fine: <b>{ksh(loanPolicy?.lateFineAmount || 0)} every {loanPolicy?.lateFineIntervalDays || 1} day(s)</b> after the due date and {loanPolicy?.graceDays || 0} grace day(s).
          </div>
          <label className="row" style={{ gap: 9, alignItems: "flex-start" }}>
            <input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
            <span>I have read and agree to the loan terms and charge schedule. I authorize the selected member to act as my guarantor.</span>
          </label>
          <button className="btn btn--green btn--block" disabled={busy || !acceptedTerms || !f.guarantorMembershipId}>{busy ? "Scoring with AI…" : "Submit request"}</button>
        </form>
      )}
    </Modal>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short" }) : "—");
