// מחזיר לדף המעקב את לוג האוטומציות ואת מצב הקבוצות מסופאבייס.
// מוגן בסיסמה (DASHBOARD_PASSWORD). מפתח הסופאבייס נשאר כאן בשרת ולא מגיע לדפדפן.
import { timingSafeEqual } from "node:crypto";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const PASSWORD = process.env.DASHBOARD_PASSWORD || "";

function passwordOk(given) {
  if (!PASSWORD || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(PASSWORD);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function rest(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

export default async (req) => {
  if (!passwordOk(req.headers.get("x-dashboard-password"))) {
    return json({ error: "סיסמה שגויה" }, 401);
  }
  if (!SUPABASE_URL || !SUPABASE_KEY) return json({ error: "סופאבייס לא מוגדר באתר" }, 500);

  const url = new URL(req.url);
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "7", 10) || 7, 1), 90);
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const fromDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

  try {
    const [log, presence] = await Promise.all([
      rest(
        `automation_log?select=id,created_at,source,action,ok,order_id,order_name,artist_name,subitem_id,phone,group_id,details,error` +
          `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=1000`
      ),
      rest(
        `group_presence?select=subitem_id,order_id,order_name,artist_name,event_date,phone,in_group,seen_on_event_day,last_seen_at,last_checked_at,attendance_marked` +
          `&event_date=gte.${fromDate}&order=event_date.asc`
      ),
    ]);
    return json({ days, generatedAt: new Date().toISOString(), log, presence });
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
};

export const config = { path: "/api/data" };
