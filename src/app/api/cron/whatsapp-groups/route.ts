import { NextRequest, NextResponse } from "next/server";
import { runScheduledSync } from "@/lib/whatsappGroups";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * בדיקת קבוצות הוואטסאפ, כל שעה (מתוזמן מסופאבייס pg_cron).
 * Authorization: Bearer WHATSAPP_SYNC_SECRET. ?force=1 מריץ גם מחוץ לשעות היום. ?dryRun=1 רק מחשב, בלי לכתוב כלום.
 */
async function handle(req: NextRequest) {
  const secret = process.env.WHATSAPP_SYNC_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "לא מורשה" }, { status: 401 });
  }
  const force = req.nextUrl.searchParams.get("force") === "1";
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  try {
    const result = await runScheduledSync({ force, dryRun });
    console.log(`[cron/whatsapp-groups] ${result.skipped ?? `${result.orders.length} orders`}`);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[cron/whatsapp-groups] failed", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
