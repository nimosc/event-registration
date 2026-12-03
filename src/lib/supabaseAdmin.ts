/**
 * גישה לסופאבייס מהשרת בלבד (service role, דרך PostgREST בלי תלות חדשה).
 * משמש ללוג האוטומציות ולמצב העבודה של בדיקת קבוצות הוואטסאפ.
 * מאנדיי נשאר מקור האמת לכל מה שהמנהלים רואים; כאן רק תיעוד ומצב עזר.
 */

const SUPABASE_URL = process.env.SUPABASE_URL?.trim().replace(/\/$/, "") ?? "";
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

async function rest(path: string, init: RequestInit & { prefer?: string } = {}): Promise<Response> {
  const { prefer, ...rest } = init;
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...rest,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...(rest.headers || {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
}

export interface AutomationLogEntry {
  source: string;
  action: string;
  ok?: boolean;
  orderId?: string | null;
  orderName?: string | null;
  artistName?: string | null;
  subitemId?: string | null;
  artistId?: string | null;
  phone?: string | null;
  groupId?: string | null;
  details?: Record<string, unknown> | null;
  error?: string | null;
}

/** לא זורק אף פעם: כשל בלוג לא אמור להפיל פעולה אמיתית. */
export async function logAutomation(entry: AutomationLogEntry): Promise<void> {
  const line = `[automation] ${entry.source}/${entry.action} ok=${entry.ok ?? true} order=${entry.orderId ?? "-"} sub=${entry.subitemId ?? "-"}${entry.error ? ` err=${entry.error}` : ""}`;
  console.log(line);
  if (!isSupabaseConfigured()) return;
  try {
    const res = await rest("automation_log", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({
        source: entry.source,
        action: entry.action,
        ok: entry.ok ?? true,
        order_id: entry.orderId ?? null,
        order_name: entry.orderName ?? null,
        artist_name: entry.artistName ?? null,
        subitem_id: entry.subitemId ?? null,
        artist_id: entry.artistId ?? null,
        phone: entry.phone ?? null,
        group_id: entry.groupId ?? null,
        details: entry.details ?? null,
        error: entry.error ?? null,
      }),
    });
    if (!res.ok) console.error("[automation] log insert failed", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.error("[automation] log insert error", err);
  }
}

export interface GroupPresenceRow {
  subitem_id: string;
  order_id: string;
  order_name: string | null;
  artist_name: string | null;
  event_date: string | null;
  phone: string | null;
  in_group: boolean | null;
  seen_on_event_day: boolean;
  checked_on_event_day: boolean;
  first_seen_at: string | null;
  last_seen_at: string | null;
  last_checked_at: string | null;
  attendance_marked: string | null;
}

export async function getGroupPresence(orderId: string): Promise<Map<string, GroupPresenceRow>> {
  const map = new Map<string, GroupPresenceRow>();
  if (!isSupabaseConfigured()) return map;
  const res = await rest(`group_presence?order_id=eq.${encodeURIComponent(orderId)}&select=*`);
  if (!res.ok) throw new Error(`group_presence read failed: ${res.status}`);
  for (const row of (await res.json()) as GroupPresenceRow[]) map.set(row.subitem_id, row);
  return map;
}

export async function upsertGroupPresence(rows: Partial<GroupPresenceRow>[]): Promise<void> {
  if (!isSupabaseConfigured() || rows.length === 0) return;
  const res = await rest("group_presence?on_conflict=subitem_id", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: JSON.stringify(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() }))),
  });
  if (!res.ok) throw new Error(`group_presence upsert failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

// ─── הגדרות זמן ריצה (app_settings) ────────────────────────────────────────

export async function getAppSetting<T>(key: string): Promise<T | null> {
  if (!isSupabaseConfigured()) return null;
  const res = await rest(`app_settings?key=eq.${encodeURIComponent(key)}&select=value`);
  if (!res.ok) throw new Error(`app_settings read failed: ${res.status}`);
  const rows = (await res.json()) as { value: T }[];
  return rows[0]?.value ?? null;
}

export async function setAppSetting(key: string, value: unknown, updatedBy: string): Promise<void> {
  if (!isSupabaseConfigured()) throw new Error("סופאבייס לא מוגדר");
  const res = await rest("app_settings?on_conflict=key", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: JSON.stringify({ key, value, updated_by: updatedBy, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`app_settings write failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}
