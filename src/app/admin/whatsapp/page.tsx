import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canManageGroupsSwitch } from "@/lib/groupsSwitchAccess";
import WhatsappGroupsClient from "./WhatsappGroupsClient";

export const dynamic = "force-dynamic";

export default async function WhatsappGroupsPage() {
  const session = await getSession();
  if (!session) redirect("/");
  if (!canManageGroupsSwitch(session)) redirect("/admin");
  return <WhatsappGroupsClient user={session} />;
}
