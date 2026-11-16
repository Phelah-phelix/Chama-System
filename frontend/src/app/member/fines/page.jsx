"use client";
import { useState } from "react";
import { Gavel, Wallet, AlertCircle, CircleDollarSign } from "lucide-react";
import { PageHead, useAsync } from "@/components/feature";
import { Section, Loading, Empty, Badge, Stat } from "@/components/ui";
import { useGroup } from "@/context/GroupContext";
import { useToast } from "@/context/ToastContext";
import { get, post, ksh } from "@/lib/api";

export default function MemberFinesPage() {
  const { group } = useGroup();
  const toast = useToast();
  const [payingId, setPayingId] = useState(null);
  const key = group?.id;
  const { data, loading, reload } = useAsync(
    () => (key ? get(`/fines/mine?groupId=${key}`) : Promise.resolve({ fines: [], outstanding: 0 })),
    [key]
  );

  async function pay(id) {
    setPayingId(id);
    try {
      await post(`/fines/${id}/pay`);
      toast.ok("Your M-Pesa prompt has been sent. Enter your PIN to confirm payment.");
      await reload();
    } catch (e) {
      toast.bad(e.message);
    } finally {
      setPayingId(null);
    }
  }

  const fines = data?.fines || [];
  const outstanding = data?.outstanding || 0;
  const unpaid = fines.filter((f) => f.status === "UNPAID");

  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="Fines"
        subtitle="Track unpaid balances, see how daily accrual works, and pay each fine through M-Pesa."
      />

      {loading ? <Loading /> : (
        <>
          <div className="stat-row">
            <Stat label="Outstanding balance" value={ksh(outstanding)} foot={`${unpaid.length} active fine(s)`} />
            <Stat label="Daily accrual" value={group ? ksh(group.fineDailyIncrease || 0) : ksh(0)} foot="per overdue day" />
            <Stat label="Grace period" value={String(group?.fineGraceDays || 0)} foot="days before accrual" />
          </div>

          <Section title="My fines" icon={<Gavel size={18} className="muted" />}>
            {fines.length === 0 ? (
              <Empty>You do not have any fines in this group yet.</Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Reason</th>
                    <th>Current</th>
                    <th>Accrual</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {fines.map((fine) => (
                    <tr key={fine.id}>
                      <td>
                        <div><b>{fine.reason || "Fine"}</b></div>
                        <div className="tiny">{fmt(fine.createdAt)}</div>
                      </td>
                      <td className="mono">{ksh(fine.amount)}</td>
                      <td>
                        {fine.accrualStopped ? (
                          <span className="tiny">Paused</span>
                        ) : (
                          <>
                            <span className="mono">{ksh(fine.dailyIncrease || 0)}/day</span>
                            <div className="tiny">{fine.accruedDays} accrued day(s)</div>
                          </>
                        )}
                      </td>
                      <td>
                        <Badge kind={fine.status === "PAID" ? "ok" : fine.status === "WAIVED" ? "muted" : "warn"}>{fine.status}</Badge>
                      </td>
                      <td>
                        {fine.status === "UNPAID" && (
                          <button className="btn btn--green btn--sm" disabled={payingId === fine.id || fine.paymentPending} onClick={() => pay(fine.id)}>
                            {fine.paymentPending ? "Prompt sent" : payingId === fine.id ? "Sending…" : "Pay now"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="How fines are calculated" icon={<AlertCircle size={18} className="muted" />}>
            <div className="stack" style={{ "--s": "12px" }}>
              <div className="row" style={{ gap: 12, alignItems: "center" }}>
                <CircleDollarSign size={18} className="muted" />
                <span>Each fine begins with its original amount, then adds KES {ksh(group?.fineDailyIncrease || 0)} for each overdue day after the grace period.</span>
              </div>
              <div className="row" style={{ gap: 12, alignItems: "center" }}>
                <Wallet size={18} className="muted" />
                <span>Leaders can pause daily increases without cancelling the debt, so you still owe the amount already accrued.</span>
              </div>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }) : "—");
