"use client";
import Link from "next/link";
import {
  ArrowRight, CreditCard, Gavel, PiggyBank, Siren, Shuffle, TrendingUp, Users,
} from "lucide-react";
import { PageHead } from "@/components/feature";

const cardStyle = { minHeight: 210 };

export default function LeaderChamaPage() {
  return (
    <div className="reveal">
      <PageHead
        base="/leader"
        baseLabel="Dashboard"
        title="My Chama"
        subtitle="Manage your group, contribution forecast, savings, merry-go-round, debt, and emergency alerts from one place."
      />

      <div className="dash-grid">
        <ChamaCard
          title="View Group"
          description="Review group details, members, join requests, and contribution activity."
          icon={<Users size={22} />}
          href="/leader/view-group"
          linkLabel="Open group"
        />
        <article className="dash-card" style={{ ...cardStyle, "--tint": "#e4f0fb" }}>
          <div className="dash-card__ic" style={{ background: "var(--ocean)" }}><TrendingUp size={22} /></div>
          <h3>My Contributions</h3>
          <p>Review contribution activity and view the AI prediction graph for future contributions.</p>
          <div className="row wrap" style={{ gap: 8, marginTop: "auto", position: "relative", zIndex: 1 }}>
            <Link className="btn btn--ghost btn--sm" href="/leader/view-group">View contributions</Link>
            <Link className="btn btn--green btn--sm" href="/leader/prediction">Prediction graph <ArrowRight size={14} /></Link>
          </div>
        </article>
        <ChamaCard
          title="Savings"
          description="Manage flexible general savings, goal-based target savings, deposits, and withdrawals."
          icon={<PiggyBank size={22} />}
          color="var(--green)"
          href="/leader/savings"
          linkLabel="Manage savings"
        />
        <ChamaCard
          title="Merry-Go-Round"
          description="Manage participating members, contribution activity, and payout order."
          icon={<Shuffle size={22} />}
          href="/leader/merry-go-round"
          linkLabel="Open merry-go-round"
        />
        <article className="dash-card" style={{ ...cardStyle, "--tint": "#e6f4dd" }}>
          <div className="dash-card__ic" style={{ background: "var(--green)" }}><Gavel size={22} /></div>
          <h3>Debt</h3>
          <p>Manage fines and loan balances, make payments, and review repayment activity.</p>
          <div className="row wrap" style={{ gap: 8, marginTop: "auto", position: "relative", zIndex: 1 }}>
            <Link className="btn btn--ghost btn--sm" href="/leader/fines">Fines</Link>
            <Link className="btn btn--ghost btn--sm" href="/leader/loans">Loans</Link>
            <Link className="btn btn--green btn--sm" href="/leader/payments?area=FINE"><CreditCard size={14} /> Pay fine</Link>
            <Link className="btn btn--green btn--sm" href="/leader/payments?area=LOAN"><CreditCard size={14} /> Pay loan</Link>
          </div>
        </article>
        <ChamaCard
          title="Emergency"
          description="Raise an urgent alert and notify every group member by SMS."
          icon={<Siren size={22} />}
          color="var(--spark)"
          href="/leader/emergency"
          linkLabel="Open emergency"
        />
      </div>
    </div>
  );
}

function ChamaCard({ title, description, icon, color = "var(--ocean)", href, linkLabel }) {
  return (
    <article className="dash-card" style={{ ...cardStyle, "--tint": "#e4f0fb" }}>
      <div className="dash-card__ic" style={{ background: color }}>{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      <Link
        className="btn btn--ghost btn--sm"
        href={href}
        style={{ alignSelf: "flex-start", marginTop: "auto", position: "relative", zIndex: 1 }}
      >
        {linkLabel} <ArrowRight size={14} />
      </Link>
    </article>
  );
}
