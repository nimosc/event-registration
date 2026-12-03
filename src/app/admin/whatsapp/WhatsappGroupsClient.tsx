"use client";

import { useCallback, useEffect, useState } from "react";
import NavBar from "@/components/NavBar";
import type { SessionUser } from "@/lib/auth";

type Mode = "off" | "test" | "on";

interface ScenarioState {
  id: string;
  name: string;
  isActive: boolean;
}

interface ModeState {
  mode: Mode;
  testOrderIds: string[];
  scenarios: ScenarioState[];
  scenariosError?: string;
  configured: { greenApi: boolean; supabase: boolean; make: boolean; cronSecret: boolean; forcedOff: boolean };
}

interface OrderSyncResult {
  orderId: string;
  orderName?: string;
  date: string;
  approved: number;
  inGroup: number;
  notInGroup: number;
  inGroupNotApproved: number;
  attendanceMarked: number;
  statusChanges: number;
  planned?: string[];
  error?: string;
}

interface DryRunResult {
  skipped?: string;
  today?: string;
  hour?: number;
  orders: OrderSyncResult[];
  error?: string;
}

const DASHBOARD_URL = "https://neshima-automations.netlify.app";

const MODE_INFO: Record<Mode, { label: string; desc: string; cls: string }> = {
  off: {
    label: "כבוי",
    desc: "Make ממשיך לטפל בקבוצות כמו היום. האפליקציה לא נוגעת בוואטסאפ.",
    cls: "bg-gray-100 text-gray-700 border-gray-300",
  },
  test: {
    label: "בדיקה",
    desc: "האפליקציה מטפלת רק בהזמנות הבדיקה שבחרת. כל השאר נשאר ב-Make.",
    cls: "bg-amber-50 text-amber-800 border-amber-300",
  },
  on: {
    label: "פעיל",
    desc: "האפליקציה מטפלת בכל הקבוצות, ותרחישי Make של הקבוצות כבויים.",
    cls: "bg-green-50 text-green-800 border-green-300",
  },
};

export default function WhatsappGroupsClient({ user }: { user: SessionUser }) {
  const [state, setState] = useState<ModeState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [testIds, setTestIds] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [dryRunning, setDryRunning] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/whatsapp-groups/mode", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setState(data);
      setTestIds((prev) => prev || (data.testOrderIds ?? []).join(", "));
      setLoadError("");
    } catch (err) {
      setLoadError(String(err instanceof Error ? err.message : err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const parsedTestIds = testIds
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));

  async function changeMode(mode: Mode) {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/whatsapp-groups/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, testOrderIds: parsedTestIds, confirm: mode === "on" ? confirmText.trim() : undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const warn = (data.warnings ?? []) as string[];
      setMessage({ ok: warn.length === 0, text: warn.length ? warn.join(" ") : `המתג עכשיו: ${MODE_INFO[mode].label}` });
      setConfirmOpen(false);
      setConfirmText("");
      await load();
    } catch (err) {
      setMessage({ ok: false, text: String(err instanceof Error ? err.message : err) });
    } finally {
      setSaving(false);
    }
  }

  async function runDry() {
    setDryRunning(true);
    setDryRun(null);
    try {
      const res = await fetch("/api/admin/whatsapp-groups/dry-run", { method: "POST" });
      const data = await res.json();
      setDryRun(res.ok ? data : { orders: [], error: data.error ?? `HTTP ${res.status}` });
    } catch (err) {
      setDryRun({ orders: [], error: String(err) });
    } finally {
      setDryRunning(false);
    }
  }

  const c = state?.configured;
  const ready = Boolean(c && c.greenApi && c.supabase && c.make && c.cronSecret && !c.forcedOff);
  const mode = state?.mode ?? "off";
  const totals = dryRun?.orders.reduce(
    (t, o) => ({
      approved: t.approved + o.approved,
      inGroup: t.inGroup + o.inGroup,
      changes: t.changes + o.statusChanges + o.attendanceMarked,
      errors: t.errors + (o.error ? 1 : 0),
    }),
    { approved: 0, inGroup: 0, changes: 0, errors: 0 }
  );

  return (
    <div className="min-h-screen bg-gray-50" dir="rtl">
      <NavBar userName={user.name} userRole={user.role} userId={user.id} userLocation={user.location} />
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <h1 className="text-2xl font-bold text-gray-900">קבוצות וואטסאפ</h1>
          <a href={DASHBOARD_URL} target="_blank" rel="noreferrer" className="btn-secondary text-sm">
            יומן האוטומציות ↗
          </a>
        </div>

        {loadError && <div className="card p-4 text-red-700 bg-red-50">{loadError}</div>}
        {!state && !loadError && <div className="card p-6 animate-pulse h-40" />}

        {state && (
          <>
            {/* מצב נוכחי */}
            <section className="card p-6 space-y-4">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-gray-600">מצב נוכחי:</span>
                <span className={`px-3 py-1 rounded-full border font-semibold ${MODE_INFO[mode].cls}`}>
                  {MODE_INFO[mode].label}
                </span>
                {mode === "test" && state.testOrderIds.length > 0 && (
                  <span className="text-sm text-gray-600">הזמנות: {state.testOrderIds.join(", ")}</span>
                )}
              </div>
              <p className="text-gray-700">{MODE_INFO[mode].desc}</p>

              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg border border-gray-200 p-3 space-y-1">
                  <div className="font-semibold text-gray-800 mb-1">תרחישי Make</div>
                  {state.scenariosError && <div className="text-red-600">{state.scenariosError}</div>}
                  {state.scenarios.map((s) => (
                    <div key={s.id} className="flex justify-between gap-2">
                      <span className="truncate">{s.name}</span>
                      <span className={s.isActive ? "text-green-700" : "text-gray-500"}>{s.isActive ? "דולק" : "כבוי"}</span>
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border border-gray-200 p-3 space-y-1">
                  <div className="font-semibold text-gray-800 mb-1">הגדרות בשרת</div>
                  {[
                    ["Green API", c!.greenApi],
                    ["Supabase", c!.supabase],
                    ["Make API", c!.make],
                    ["בדיקה שעתית", c!.cronSecret],
                  ].map(([name, ok]) => (
                    <div key={String(name)} className="flex justify-between">
                      <span>{name}</span>
                      <span className={ok ? "text-green-700" : "text-red-600"}>{ok ? "מוגדר" : "חסר"}</span>
                    </div>
                  ))}
                  {c!.forcedOff && <div className="text-red-600">המתג נעול בשרת</div>}
                </div>
              </div>
            </section>

            {/* בדיקה על יבש */}
            <section className="card p-6 space-y-3">
              <h2 className="text-lg font-semibold">בדיקה על יבש</h2>
              <p className="text-sm text-gray-600">
                קורא את הקבוצות של האירועים מלפני יומיים ועד שבוע קדימה, ומראה מה היה משתנה. לא כותב למאנדיי ולא שולח הודעות.
              </p>
              <button className="btn-secondary" onClick={runDry} disabled={dryRunning}>
                {dryRunning ? "בודק…" : "הרץ בדיקה על יבש"}
              </button>
              {dryRun?.error && <div className="text-red-600 text-sm">{dryRun.error}</div>}
              {dryRun?.skipped && <div className="text-gray-600 text-sm">{dryRun.skipped}</div>}
              {dryRun && totals && !dryRun.error && (
                <div className="space-y-3">
                  <div className="text-sm text-gray-700">
                    {dryRun.orders.length} אירועים עם קבוצה · {totals.inGroup} מתוך {totals.approved} מאושרים בקבוצה ·{" "}
                    {totals.changes} שינויים צפויים{totals.errors ? ` · ${totals.errors} שגיאות` : ""}
                  </div>
                  <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg">
                    {dryRun.orders.map((o) => (
                      <details key={o.orderId} className="p-3">
                        <summary className="cursor-pointer flex justify-between gap-2 text-sm">
                          <span className="font-medium truncate">
                            {o.date} · {o.orderName ?? o.orderId}
                          </span>
                          <span className={o.error ? "text-red-600" : o.notInGroup ? "text-amber-700" : "text-green-700"}>
                            {o.error ? "שגיאה" : `${o.inGroup}/${o.approved} בקבוצה`}
                          </span>
                        </summary>
                        <div className="mt-2 text-xs text-gray-600 space-y-1">
                          <div>מזהה: {o.orderId}</div>
                          {o.error && <div className="text-red-600">{o.error}</div>}
                          {(o.planned ?? []).map((line, i) => (
                            <div key={i}>• {line}</div>
                          ))}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* שינוי מצב */}
            <section className="card p-6 space-y-4">
              <h2 className="text-lg font-semibold">שינוי מצב</h2>

              <div className="space-y-2">
                <label className="block text-sm font-medium text-gray-700">מזהי הזמנות לבדיקה (מופרדים בפסיק)</label>
                <input
                  className="input-field"
                  value={testIds}
                  onChange={(e) => setTestIds(e.target.value)}
                  placeholder="למשל 5123456789"
                  dir="ltr"
                />
                <button
                  className="btn-secondary"
                  disabled={saving || !ready || parsedTestIds.length === 0}
                  onClick={() => changeMode("test")}
                >
                  מצב בדיקה להזמנות האלה
                </button>
              </div>

              <div className="flex gap-3 flex-wrap pt-2 border-t border-gray-100">
                {mode !== "on" && (
                  <button className="btn-success" disabled={saving || !ready} onClick={() => setConfirmOpen(true)}>
                    הפעל לכל האירועים
                  </button>
                )}
                {mode !== "off" && (
                  <button className="btn-danger" disabled={saving} onClick={() => changeMode("off")}>
                    כבה (חזרה ל-Make)
                  </button>
                )}
              </div>
              {!ready && <div className="text-sm text-red-600">חסרות הגדרות בשרת, אי אפשר להפעיל.</div>}
              {message && (
                <div className={`text-sm ${message.ok ? "text-green-700" : "text-red-600"}`}>{message.text}</div>
              )}
            </section>
          </>
        )}
      </main>

      {confirmOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => !saving && setConfirmOpen(false)}>
          <div className="bg-white rounded-xl p-6 max-w-md w-full space-y-4" onClick={(e) => e.stopPropagation()} dir="rtl">
            <h3 className="text-lg font-bold">להפעיל את קבוצות הוואטסאפ?</h3>
            <ul className="text-sm text-gray-700 list-disc pr-5 space-y-1">
              <li>תרחישי Make של הקבוצות יכובו (5244361, 5381642).</li>
              <li>מכאן: אישור, דחייה וביטול רישום יעדכנו את הקבוצה וישלחו הודעה לאומן מהאפליקציה.</li>
              <li>בדיקה כל שעה 08:00–21:00, ואישור הגעה לפי הבדיקה של 21:00 בערב האירוע.</li>
              <li>אפשר לחזור אחורה בכל רגע בכפתור "כבה".</li>
            </ul>
            <label className="block text-sm">
              כדי לאשר, כתוב <b>הפעל</b>:
              <input className="input-field mt-1" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus />
            </label>
            <div className="flex gap-3">
              <button
                className="btn-success"
                disabled={saving || confirmText.trim() !== "הפעל"}
                onClick={() => changeMode("on")}
              >
                {saving ? "מפעיל…" : "הפעל"}
              </button>
              <button className="btn-secondary" disabled={saving} onClick={() => setConfirmOpen(false)}>
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
