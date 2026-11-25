"use client";
import { useGroup } from "@/context/GroupContext";
import SavingsView from "@/components/SavingsView";

export default function MemberSavingsPage() {
  const { group } = useGroup();
  return <SavingsView groupId={group?.id} base="/member" />;
}
