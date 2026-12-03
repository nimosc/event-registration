import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canManageGroupsSwitch } from "@/lib/groupsSwitchAccess";
import { runScheduledSync } from "@/lib/whatsappGroups";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** בדיקה "על יבש" של כל האירועים בטווח: קורא מהקבוצות וממאנדיי, לא כותב ולא שולח כלום. */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
  if (!canManageGroupsSwitch(session)) return NextResponse.json({ error: "גישה נדחתה" }, { status: 403 });
  try {
    return NextResponse.json(await runScheduledSync({ dryRun: true }));
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
