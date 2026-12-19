"use client";
import { useState } from "react";
import { FileBarChart, Printer, Search, Users } from "lucide-react";
import { useAsync } from "@/components/feature";
import { Badge, Empty, Loading, Section, Stat } from "@/components/ui";
import { get, ksh } from "@/lib/api";

const AREAS = [
  ["CHAMA", "Chama contributions"],
  ["SAVINGS", "Savings"],
  ["FINES", "Fines"],
  ["LOANS", "Loans"],
  ["MERRY_GO_ROUND", "Merry-go-round"],
];

export default function ReportsView({ groupId, initialArea = "CHAMA" }) {
  const [area, setArea] = useState(initialArea);
  const [memberSearch, setMemberSearch] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const { data: summary, loading: summaryLoading, error: summaryError } = useAsync(
    () => (groupId ? get(`/reports/summary?groupId=${groupId}`) : Promise.resolve(null)),
    [groupId]
  );
  const { data: report, loading: reportLoading, error: reportError } = useAsync(
    () => (groupId ? get(`/reports/ledger?groupId=${groupId}&area=${area}`) : Promise.resolve(null)),
    [groupId, area]
  );

  if (!groupId) return null;
  if (summaryLoading || reportLoading) return <Loading />;
  if (summaryError || reportError) return <Empty>{summaryError || reportError}</Empty>;

  const stats = summary?.totals || {};
  const members = summary?.perMember || [];
  const records = report?.records || [];
  const rounds = report?.rounds || [];
  const monthly = summary?.monthly || [];
  const monthlyValues = monthly.map((month) => ({
    label: month.label,
    amount: finiteAmount(month.amount),
  }));
  const chartWidth = 900;
  const chartHeight = 340;
  const chartMargin = { top: 34, right: 24, bottom: 48, left: 76 };
  const plotWidth = chartWidth - chartMargin.left - chartMargin.right;
  const plotHeight = chartHeight - chartMargin.top - chartMargin.bottom;
  const chartMax = Math.max(100, ...monthlyValues.map((month) => month.amount)) * 1.15;
  const barSlot = plotWidth / Math.max(monthlyValues.length, 1);
  const barWidth = Math.min(72, barSlot * 0.58);
  const monthChartId = `report-monthly-${groupId}`;
  const memberQuery = memberSearch.trim().toLowerCase();
  const memberRows = [...members]
    .sort((a, b) => (b.contributed || 0) - (a.contributed || 0))
    .filter((member) => !memberQuery || member.name.toLowerCase().includes(memberQuery));
  const recordQuery = recordSearch.trim().toLowerCase();
  const visibleRecords = records.filter((record) => !recordQuery || [
    record.memberName, record.status, record.method, record.detail, record.receipt,
  ].some((value) => String(value || "").toLowerCase().includes(recordQuery)));
  const statusAmounts = new Map();
  for (const record of records) {
    const current = statusAmounts.get(record.status) || { count: 0, amount: 0 };
    current.count += 1;
    current.amount += Number(record.amount) || 0;
    statusAmounts.set(record.status, current);
  }
  const statusBreakdown = [...statusAmounts.entries()].sort(([a], [b]) => a.localeCompare(b));
  const savingsByType = records
    .filter((record) => record.status === "PAID")
    .reduce((totals, record) => {
      const detail = String(record.detail || "");
      const type = detail.startsWith("Target savings") ? "target" : "general";
      totals[type] += Number(record.amount) || 0;
      return totals;
    }, { general: 0, target: 0 });
  const paidContributions = members.reduce((sum, member) => sum + (member.contributed || 0), 0);

  return (
    <>
      <div className="stat-row">
        <Stat label="Paid contributions" value={ksh(stats.contributions)} foot="All contribution categories" />
        <Stat label="Chama contributions" value={ksh(stats.chamaContributions)} />
        <Stat label="Savings collected" value={ksh(stats.savings)} foot={`${stats.savingsGeneral != null ? ksh(stats.savingsGeneral) : "—"} general · ${stats.savingsTarget != null ? ksh(stats.savingsTarget) : "—"} target`} />
        <Stat label="Merry-go-round" value={ksh(stats.merryGoRoundContributions)} />
        <Stat label="Loans outstanding" value={ksh(report?.area === "LOANS" ? report.outstanding : stats.loanOutstanding)} foot={`${stats.activeLoans || 0} active approved loan(s)`} />
        <Stat label="Fines collected" value={ksh(stats.fines)} foot="Paid fines" />
        <Stat label="Estimated pot balance" value={accountingKsh(stats.balance)} foot="Paid contributions + paid fines − outstanding loans" />
      </div>

      <Section title="Contribution trend · last six months" icon={<FileBarChart size={18} className="muted" />}>
        {monthlyValues.length === 0 || !monthlyValues.some((month) => month.amount > 0) ? (
          <Empty>No paid contribution activity in the last six months.</Empty>
        ) : (
          <>
            <div className="chart-wrap" style={{ height: "auto", minHeight: 0, overflow: "visible", padding: 8, border: "1px solid #d7e5f2", borderRadius: 14, background: "linear-gradient(180deg, #f8fbff 0%, #fff 100%)" }}>
              <svg
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                role="img"
                aria-label="Monthly paid contribution totals for the last six months"
                style={{ display: "block", width: "100%", height: "auto" }}
              >
                <defs>
                  <linearGradient id={monthChartId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0e7490" />
                    <stop offset="100%" stopColor="#2563eb" />
                  </linearGradient>
                </defs>
                {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
                  const value = chartMax * fraction;
                  const lineY = chartMargin.top + plotHeight * (1 - fraction);
                  return (
                    <g key={fraction}>
                      <line
                        x1={chartMargin.left}
                        x2={chartWidth - chartMargin.right}
                        y1={lineY}
                        y2={lineY}
                        stroke="#d7e4f0"
                        strokeDasharray={fraction === 0 ? undefined : "4 5"}
                      />
                      <text
                        x={chartMargin.left - 10}
                        y={lineY + 4}
                        textAnchor="end"
                        fill="#334e68"
                        fontSize="12"
                        fontWeight="600"
                      >
                        {shortKsh(value)}
                      </text>
                    </g>
                  );
                })}
                {monthlyValues.map((month, index) => {
                  const barHeight = (month.amount / chartMax) * plotHeight;
                  const barX = chartMargin.left + barSlot * index + (barSlot - barWidth) / 2;
                  const barY = chartMargin.top + plotHeight - barHeight;
                  return (
                    <g key={`${month.label}-${index}`}>
                      <rect
                        x={barX}
                        y={barY}
                        width={barWidth}
                        height={Math.max(barHeight, month.amount > 0 ? 2 : 0)}
                        rx="7"
                        fill={`url(#${monthChartId})`}
                      >
                        <title>{`${month.label}: ${ksh(month.amount)} paid contributions`}</title>
                      </rect>
                      {month.amount > 0 && (
                        <text
                          x={barX + barWidth / 2}
                          y={Math.max(chartMargin.top + 14, barY - 8)}
                          textAnchor="middle"
                          fill="#164e63"
                          fontSize="11"
                          fontWeight="700"
                        >
                          {shortKsh(month.amount)}
                        </text>
                      )}
                      <text
                        x={barX + barWidth / 2}
                        y={chartHeight - 16}
                        textAnchor="middle"
                        fill="#334e68"
                        fontSize="12"
                        fontWeight="600"
                      >
                        {month.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
            <p className="tiny">These monthly figures include paid chama, savings, and merry-go-round contributions.</p>
          </>
        )}
      </Section>

      <Section title="Member financial breakdown" icon={<Users size={18} className="muted" />}>
        <div className="between wrap" style={{ gap: 12, marginBottom: 14 }}>
          <p className="tiny">Sorted by paid contributions · group total: {ksh(paidContributions)}</p>
          <label className="row" style={{ gap: 8, maxWidth: 280 }}>
            <Search size={16} className="muted" />
            <input className="input" value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Find a member" aria-label="Find a member" />
          </label>
        </div>
        {memberRows.length === 0 ? <Empty>{members.length ? "No member matches that search." : "No active group members to report."}</Empty> : (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Total paid</th>
                  <th>Chama</th>
                  <th>Savings</th>
                  <th>Merry-go-round</th>
                  <th>Loans issued</th>
                  <th>Loan balance</th>
                  <th>Fines incurred</th>
                </tr>
              </thead>
              <tbody>
                {memberRows.map((member) => (
                  <tr key={member.membershipId}>
                    <td><b>{member.name}</b><div className="tiny">{shareOfGroup(member.contributed, paidContributions)}% of paid contributions</div></td>
                    <td className="mono"><b>{ksh(member.contributed)}</b></td>
                    <td className="mono">{ksh(member.chamaContributions)}</td>
                    <td className="mono">{ksh(member.savings)}</td>
                    <td className="mono">{ksh(member.merryGoRoundContributions)}</td>
                    <td className="mono">{ksh(member.loans)}</td>
                    <td className="mono">{ksh(member.outstanding)}</td>
                    <td className="mono">{ksh(member.fines)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="pill-tabs" style={{ marginBottom: 18, flexWrap: "wrap" }}>
        {AREAS.map(([key, label]) => (
          <button key={key} className={area === key ? "active" : ""} onClick={() => setArea(key)}>
            {label}
          </button>
        ))}
      </div>

      <Section
        title={`${AREAS.find(([key]) => key === area)?.[1]} transaction breakdown`}
        icon={<FileBarChart size={18} className="muted" />}
        action={<button className="btn btn--ghost" onClick={() => window.print()}><Printer size={18} /> Print / save PDF</button>}
      >
        <div className="between wrap" style={{ marginBottom: 14 }}>
          <div className="tiny">{records.length} total record(s) · {visibleRecords.length} shown · group-wide</div>
          <Badge kind="info">{area === "LOANS" ? "Approved disbursed" : "Paid total"}: {ksh(report?.total)}</Badge>
        </div>
        <div className="stat-row" style={{ marginBottom: 18 }}>
          {statusBreakdown.map(([status, value]) => (
            <Stat key={status} label={statusLabel(status)} value={ksh(value.amount)} foot={`${value.count} record(s)`} />
          ))}
          {area === "LOANS" && (
            <>
              <Stat label="Repaid" value={ksh(report?.repaid)} foot="Confirmed loan repayments" />
              <Stat label="Outstanding" value={ksh(report?.outstanding)} foot="Approved loans only" />
            </>
          )}
          {area === "SAVINGS" && (
            <>
              <Stat label="General savings" value={ksh(savingsByType.general)} foot="Flexible savings" />
              <Stat label="Target savings" value={ksh(savingsByType.target)} foot="Goal-based savings" />
            </>
          )}
        </div>
        <label className="row" style={{ gap: 8, maxWidth: 360, marginBottom: 14 }}>
          <Search size={16} className="muted" />
          <input className="input" value={recordSearch} onChange={(event) => setRecordSearch(event.target.value)} placeholder="Search member, status, details, or receipt" aria-label="Search transaction records" />
        </label>

        {area === "LOANS" && report?.records?.length > 0 && (
          <div className="row wrap" style={{ gap: 8, marginBottom: 14 }}>
            <Badge kind="info">Requested / approved / rejected values are shown by loan status</Badge>
          </div>
        )}

        {area === "MERRY_GO_ROUND" && (
          <div style={{ marginBottom: 18 }}>
            <div className="section-title"><Users size={18} className="muted" /> Round numbers and payout order</div>
            {rounds.length === 0 ? <Empty>No round has been started yet.</Empty> : (
              <div className="stack" style={{ "--s": "14px" }}>
                {rounds.map((round) => (
                  <div className="panel" key={round.id}>
                    <div className="between wrap" style={{ marginBottom: 8 }}>
                      <b>Round #{round.id} · {fmt(round.createdAt)}</b>
                      <Badge kind={round.status === "OPEN" ? "info" : "muted"}>{round.status === "OPEN" ? "Current" : "Completed"}</Badge>
                    </div>
                    {round.members.map((member) => (
                      <div className="list-row" key={member.membershipId} style={{ padding: "7px 0" }}>
                        <div className="row"><div className="avatar-sm">{member.number}</div><b>{member.name}</b></div>
                        {member.number === 1 && <Badge kind="info">First payout</Badge>}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {records.length === 0 ? <Empty>No {areaLabel(area).toLowerCase()} records yet.</Empty> : visibleRecords.length === 0 ? <Empty>No transactions match that search.</Empty> : (
          <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>{area === "LOANS" ? "Loan amount" : "Amount"}</th>
                {area === "LOANS" && <><th>Repaid</th><th>Balance</th></>}
                {["CHAMA", "SAVINGS", "MERRY_GO_ROUND", "FINES"].includes(area) && <th>Payment method</th>}
                {area === "LOANS" && <th>Repayment method</th>}
                <th>Date</th><th>Status</th><th>Details</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((record) => (
                <tr key={record.id}>
                  <td><b>{record.memberName}</b></td>
                  <td className="mono">{ksh(record.amount)}</td>
                  {area === "LOANS" && (
                    <>
                      <td className="mono">{ksh(record.paidAmount)}</td>
                      <td className="mono">{ksh(record.outstanding)}</td>
                    </>
                  )}
                  {["CHAMA", "SAVINGS", "MERRY_GO_ROUND", "FINES"].includes(area) && (
                    <td>{paymentMethodLabel(record.method)}</td>
                  )}
                  {area === "LOANS" && (
                    <td>{(record.paymentMethods || []).map(paymentMethodLabel).join(", ") || "—"}</td>
                  )}
                  <td>{fmt(record.date)}</td>
                  <td>
                    <Badge kind={record.status === "PAID" || record.status === "APPROVED" ? "ok" : record.status === "PENDING" || record.status === "UNPAID" ? "warn" : "muted"}>
                      {record.status}
                    </Badge>
                  </td>
                  <td>{[record.detail, record.receipt ? `M-Pesa: ${record.receipt}` : null].filter(Boolean).join(" · ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Section>
    </>
  );
}

function areaLabel(area) {
  return AREAS.find(([key]) => key === area)?.[1] || "Report";
}

function statusLabel(status) {
  return ({
    PAID: "Paid",
    PENDING: "Pending",
    FAILED: "Failed",
    UNPAID: "Unpaid",
    WAIVED: "Waived",
    APPROVED: "Approved",
    REJECTED: "Rejected",
  })[status] || status;
}

function shareOfGroup(amount, total) {
  return total > 0 ? Math.round((Number(amount || 0) / total) * 100) : 0;
}

function finiteAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, amount) : 0;
}

function shortKsh(value) {
  return Math.abs(value) >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : Number(value).toLocaleString("en-KE");
}

function accountingKsh(value) {
  const amount = Number(value || 0);
  return amount < 0
    ? `(KES ${Math.abs(amount).toLocaleString("en-KE", { maximumFractionDigits: 0 })})`
    : ksh(amount);
}

function paymentMethodLabel(method) {
  return ({ MPESA: "M-Pesa", CASH: "Cash", BANK: "Bank" })[method] || method || "—";
}

const fmt = (date) => date ? new Date(date).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }) : "—";
