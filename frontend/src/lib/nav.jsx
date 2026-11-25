import {
  LayoutGrid, PlusCircle, Users, HandCoins, CalendarDays, Megaphone,
  LifeBuoy, FileBarChart, Settings, CreditCard,
} from "lucide-react";

/**
 * Single source of truth for dashboard navigation + cards.
 * `tint`/`color` drive the coloured icon tiles. `desc` is the card blurb.
 */
export const leaderNav = [
  { href: "/leader", label: "Dashboard", icon: <LayoutGrid size={18} />, color: "var(--navy)", tint: "#e6edf6", desc: "Your chama at a glance." },
  { href: "/leader/create-group", label: "Create Group", icon: <PlusCircle size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Name it, set its purpose, generate a join token and start contributions." },
  { href: "/leader/chama", label: "My Chama", icon: <Users size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "View your group, contributions, savings, rounds, debt, and emergency support.", activePaths: ["/leader/view-group", "/leader/prediction", "/leader/savings", "/leader/merry-go-round", "/leader/fines", "/leader/emergency"] },
  { href: "/leader/payments", label: "Make Payment", icon: <CreditCard size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "Pay contributions, savings, merry-go-round, fines, or approved loans." },
  { href: "/leader/announcements", label: "Announcement", icon: <Megaphone size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Post and manage group notices; members are alerted by SMS." },
  { href: "/leader/calendar", label: "Calendar", icon: <CalendarDays size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Set meeting dates and venues for the group." },
  { href: "/leader/loans", label: "Loans", icon: <HandCoins size={18} />, color: "var(--green)", tint: "#e6f4dd", desc: "Review loan requests, risk details, approvals, and repayments." },
  { href: "/leader/reports", label: "Reports & Statements", icon: <FileBarChart size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Review financial totals, member balances, and detailed activity by category." },
  { href: "/leader/help", label: "Chatbot", icon: <LifeBuoy size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "Chat with Rafiki or browse help for running your chama." },
  { href: "/leader/settings", label: "Settings", icon: <Settings size={18} />, color: "var(--navy)", tint: "#e6edf6", desc: "Manage your profile, password and notifications." },
];

export const memberNav = [
  { href: "/member", label: "Dashboard", icon: <LayoutGrid size={18} />, color: "var(--navy)", tint: "#e6edf6", desc: "Your savings at a glance." },
  { href: "/member/chama", label: "My Chama", icon: <Users size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "Your group, contributions, savings, emergency support, and debt.", activePaths: ["/member/view-group", "/member/contribution", "/member/savings", "/member/merry-go-round", "/member/emergency", "/member/fines"] },
  { href: "/member/payments", label: "Make Payment", icon: <CreditCard size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "Pay contributions, savings, fines, loans, or merry-go-round." },
  { href: "/member/announcements", label: "Announcement", icon: <Megaphone size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Read group notices and updates." },
  { href: "/member/calendar", label: "Calendar", icon: <CalendarDays size={18} />, color: "var(--teal)", tint: "#dcf3f2", desc: "View upcoming events and venues." },
  { href: "/member/loan", label: "Loans", icon: <HandCoins size={18} />, color: "var(--green)", tint: "#e6f4dd", desc: "Request a loan, review its status, and make repayments." },
  { href: "/member/reports", label: "Report", icon: <FileBarChart size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Transparent group and member financial records." },
  { href: "/member/help", label: "Chatbot", icon: <LifeBuoy size={18} />, color: "var(--ocean)", tint: "#e4f0fb", desc: "Ask Rafiki for help using Pamoja." },
  { href: "/member/settings", label: "Settings", icon: <Settings size={18} />, color: "var(--navy)", tint: "#e6edf6", desc: "Manage your profile, password and group." },
];
