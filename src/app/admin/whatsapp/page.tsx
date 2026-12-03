import { redirect } from "next/navigation";
import { getSession, isAdmin } from "@/lib/auth";
import WhatsappGroupsClient from "./WhatsappGroupsClient";

export const dynamic = "force-dynamic";

export default async function WhatsappGroupsPage() {
  const session = await getSession();
  if (!session) redirect("/");
  if (!isAdmin(session.role)) redirect("/orders");
  return <WhatsappGroupsClient user={session} />;
}
