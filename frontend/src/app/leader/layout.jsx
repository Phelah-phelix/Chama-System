import "../dashboard.css";
import DashboardShell from "@/components/DashboardShell";
import { leaderNav } from "@/lib/nav";

// The dashboard home page also renders cards for the other primary destinations.
export default function LeaderLayout({ children }) {
  return (
    <DashboardShell role="LEADER" nav={leaderNav}>
      {children}
    </DashboardShell>
  );
}
