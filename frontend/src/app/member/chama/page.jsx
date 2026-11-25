"use client";
import Link from "next/link";
import {
  ArrowRight, CreditCard, Gavel, PiggyBank, Siren, Shuffle, Users, Wallet,
} from "lucide-react";
import { PageHead } from "@/components/feature";
import { useGroup } from "@/context/GroupContext";

const cardStyle = { minHeight: 210 };

export default function MemberChamaPage() {
  const { group } = useGroup();

  return (
    <div className="reveal">
      <PageHead
        base="/member"
        baseLabel="Dashboard"
        title="My Chama"
        subtitle={`Your group workspace${group?.name ? ` for ${group.name}` : ""}. View activity and make payments from one place.`}
      />

      <div className="dash-grid">
        <ChamaCard
          title="View Group"
          description="See your group details and active members."
          icon={<Users size={22} />}
          color="var(--teal)"
          href="/member/view-group"
          linkLabel="View group"
        />
        <ChamaCard
          title="My Contributions"
          description="Review your chama contribution history."
          icon={<Wallet size={22} />}
          href="/member/contribution"
          linkLabel="View contributions"
          paymentArea="CHAMA"
        />
        <ChamaCard
          title="Savings"
          description="Track your savings and add to your balance."
          icon={<PiggyBank size={22} />}
          color="var(--green)"
          href="/member/savings"
          linkLabel="View savings"
          paymentArea="SAVINGS"
        />
        <ChamaCard
          title="Merry Go Round"
          description="See your payout position and round contributions."
          icon={<Shuffle size={22} />}
          color="var(--teal)"
          href="/member/merry-go-round"
          linkLabel="View round"
          paymentArea="MERRY_GO_ROUND"
        />
        <ChamaCard
          title="Emergency"
          description="View group emergency alerts or send a private request to your leaders."
          icon={<Siren size={22} />}
          color="var(--spark)"
          href="/member/emergency"
          linkLabel="Open emergency"
        />
        <article className="dash-card" style={{ ...cardStyle, "--tint": "#e6f4dd" }}>
          <div className="dash-card__ic" style={{ background: "var(--green)" }}><Gavel size={22} /></div>
          <h3>Debt</h3>
          <p>Review fines and loan balances, then pay what you owe.</p>
          <div className="row wrap" style={{ gap: 8, marginTop: "auto", position: "relative", zIndex: 1 }}>
            <Link className="btn btn--ghost btn--sm" href="/member/fines">Fines</Link>
            <Link className="btn btn--ghost btn--sm" href="/member/loan">Loans</Link>
            <Link className="btn btn--green btn--sm" href="/member/payments?area=FINE">
              <CreditCard size={14} /> Pay fine
            </Link>
            <Link className="btn btn--green btn--sm" href="/member/payments?area=LOAN">
              <CreditCard size={14} /> Pay loan
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}

function ChamaCard({ title, description, icon, color = "var(--ocean)", href, linkLabel, paymentArea }) {
  return (
    <article className="dash-card" style={{ ...cardStyle, "--tint": "#e4f0fb" }}>
      <div className="dash-card__ic" style={{ background: color }}>{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      <div className="row wrap" style={{ gap: 8, marginTop: "auto", position: "relative", zIndex: 1 }}>
        <Link className="btn btn--ghost btn--sm" href={href}>
          {linkLabel} <ArrowRight size={14} />
        </Link>
        {paymentArea && (
          <Link className="btn btn--green btn--sm" href={`/member/payments?area=${paymentArea}`}>
            <CreditCard size={14} /> Pay
          </Link>
        )}
      </div>
    </article>
  );
}
