import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { canManageGroupsSwitch } from "@/lib/groupsSwitchAccess";
import { getGroupsSettings, saveGroupsSettings, type GroupsMode } from "@/lib/whatsappGroups";
import { getGroupScenarios, isMakeConfigured, setGroupScenariosActive, type ScenarioState } from "@/lib/makeScenarios";
import { isGreenApiConfigured } from "@/lib/greenApi";
import { isSupabaseConfigured, logAutomation } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function readScenarios(): Promise<{ scenarios: ScenarioState[]; scenariosError?: string }> {
  if (!isMakeConfigured()) return { scenarios: [], scenariosError: "MAKE_API_TOKEN לא מוגדר" };
  try {
    return { scenarios: await getGroupScenarios() };
  } catch (err) {
    return { scenarios: [], scenariosError: String(err) };
  }
}

async function requireAdmin() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "לא מורשה" }, { status: 401 }) };
  if (!canManageGroupsSwitch(session)) return { error: NextResponse.json({ error: "גישה נדחתה" }, { status: 403 }) };
  return { session };
}

/** מצב המתג + מצב תרחישי Make + מה מוגדר. */
export async function GET() {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const settings = await getGroupsSettings(true);
  return NextResponse.json({
    ...settings,
    ...(await readScenarios()),
    configured: {
      greenApi: isGreenApiConfigured(),
      supabase: isSupabaseConfigured(),
      make: isMakeConfigured(),
      cronSecret: Boolean(process.env.WHATSAPP_SYNC_SECRET?.trim()),
      forcedOff: process.env.WHATSAPP_GROUPS_MODE?.trim().toLowerCase() === "disabled",
    },
  });
}

/**
 * שינוי המתג.
 * ל"פעיל": קודם מכבים את תרחישי Make (5244361, 5381642), ורק אם הצליח שומרים "פעיל" — כדי ששתי מערכות לא יטפלו באותה קבוצה.
 * מ"פעיל" למצב אחר: שומרים, ואז מדליקים חזרה את תרחישי Make.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const session = auth.session;

  const body = (await req.json().catch(() => ({}))) as { mode?: string; testOrderIds?: unknown; confirm?: string };
  const mode = body.mode as GroupsMode;
  if (mode !== "off" && mode !== "test" && mode !== "on") {
    return NextResponse.json({ error: "מצב לא תקין" }, { status: 400 });
  }
  const testOrderIds = (Array.isArray(body.testOrderIds) ? body.testOrderIds : [])
    .map((id) => String(id).trim())
    .filter((id) => /^\d+$/.test(id));
  if (mode === "test" && testOrderIds.length === 0) {
    return NextResponse.json({ error: "במצב בדיקה צריך לפחות מזהה הזמנה אחד" }, { status: 400 });
  }
  if (mode === "on" && body.confirm !== "הפעל") {
    return NextResponse.json({ error: "חסר אישור הפעלה" }, { status: 400 });
  }
  if (!isSupabaseConfigured() || !isGreenApiConfigured()) {
    return NextResponse.json({ error: "Supabase או Green API לא מוגדרים בשרת" }, { status: 400 });
  }
  if (process.env.WHATSAPP_GROUPS_MODE?.trim().toLowerCase() === "disabled") {
    return NextResponse.json({ error: "המתג נעול בשרת (WHATSAPP_GROUPS_MODE=disabled)" }, { status: 400 });
  }

  const before = await getGroupsSettings(true);
  const warnings: string[] = [];

  if (mode === "on") {
    if (!isMakeConfigured()) {
      return NextResponse.json({ error: "אי אפשר להפעיל: MAKE_API_TOKEN לא מוגדר, ולא אכבה את Make" }, { status: 400 });
    }
    try {
      await setGroupScenariosActive(false);
    } catch (err) {
      // מנסים להחזיר את מה שכן כובה, ולא מפעילים
      await setGroupScenariosActive(true).catch(() => {});
      await logAutomation({ source: "whatsapp-groups", action: "mode", ok: false, details: { from: before.mode, to: mode, by: session.name }, error: String(err) });
      return NextResponse.json({ error: `לא הופעל: ${String(err)}` }, { status: 502 });
    }
  }

  await saveGroupsSettings({ mode, testOrderIds }, session.name);

  if (before.mode === "on" && mode !== "on" && isMakeConfigured()) {
    try {
      await setGroupScenariosActive(true);
    } catch (err) {
      warnings.push(`המתג נשמר, אבל לא הצלחתי להדליק את Make בחזרה: ${String(err)}`);
    }
  }

  await logAutomation({
    source: "whatsapp-groups",
    action: "mode",
    ok: warnings.length === 0,
    details: { from: before.mode, to: mode, testOrderIds, by: session.name },
    error: warnings.join("; ") || undefined,
  });
  console.log(`[whatsapp-groups/mode] ${session.name}: ${before.mode} → ${mode}`);

  return NextResponse.json({ mode, testOrderIds, warnings, ...(await readScenarios()) });
}
