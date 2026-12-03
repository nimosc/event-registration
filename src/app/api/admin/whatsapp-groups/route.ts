import { NextRequest, NextResponse } from "next/server";
import { getSession, isAdmin } from "@/lib/auth";
import { isGroupsActiveForOrder, syncOrderGroup } from "@/lib/whatsappGroups";

export const maxDuration = 60;

/** "בדוק עכשיו" בכרטיס ההזמנה: בדיקת הקבוצה של הזמנה אחת. dryRun מותר תמיד ולא כותב כלום. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
  if (!isAdmin(session.role)) return NextResponse.json({ error: "גישה נדחתה" }, { status: 403 });

  const { orderId, dryRun } = (await req.json().catch(() => ({}))) as { orderId?: string; dryRun?: boolean };
  if (!orderId || !/^\d+$/.test(orderId)) return NextResponse.json({ error: "מזהה הזמנה לא תקין" }, { status: 400 });
  if (!dryRun && !(await isGroupsActiveForOrder(orderId))) {
    return NextResponse.json({ error: "בדיקת הקבוצות כבויה להזמנה הזו" }, { status: 400 });
  }

  const result = await syncOrderGroup(orderId, { dryRun: Boolean(dryRun) });
  if (result.error) return NextResponse.json({ error: result.error, result }, { status: 500 });
  return NextResponse.json({ result });
}
