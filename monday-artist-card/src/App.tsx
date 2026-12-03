import { useCallback, useEffect, useMemo, useState } from "react";
import type { CardData, Period } from "../shared/types";
import { availableYears, computeMetrics } from "../shared/metrics";
import { HEBREW_MONTHS } from "../shared/format";
import { loadCard } from "./api";
import { getItemContext, insideMonday, isDevMode, onContextChange } from "./mondayClient";
import { MetricTiles } from "./components/MetricTiles";
import { EventsTable } from "./components/EventsTable";
import { UploadDialog } from "./components/UploadDialog";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: CardData };

export default function App() {
  const [itemId, setItemId] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [period, setPeriod] = useState<Period>({ year: new Date().getFullYear(), month: null });
  const [uploadOpen, setUploadOpen] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (!insideMonday && !isDevMode) {
      setState({ kind: "error", message: "הכרטיס עובד בתוך Monday, בלשונית \"כרטיס אומן\" של פריט בלוח האומנים." });
      return;
    }
    let cancelled = false;
    const apply = (ctx: { itemId: string; theme: string }) => {
      if (cancelled) return;
      document.documentElement.dataset.theme = ctx.theme;
      if (ctx.itemId) setItemId(ctx.itemId);
    };
    getItemContext()
      .then(apply)
      .catch(() => setState({ kind: "error", message: "לא הצלחנו לקרוא את הפריט הפתוח ב-Monday" }));
    const off = onContextChange(apply);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const refresh = useCallback(async (id: string) => {
    setState({ kind: "loading" });
    try {
      const data = await loadCard(id);
      setState({ kind: "ready", data });
      setPeriod((p) => ({ ...p, year: p.year || Number(data.today.slice(0, 4)) }));
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : "שגיאה בטעינת הכרטיס" });
    }
  }, []);

  useEffect(() => {
    // טעינה מחדש כשהפריט הפתוח ב-Monday משתנה
    if (itemId) void refresh(itemId);
  }, [itemId, refresh]);

  const data = state.kind === "ready" ? state.data : null;
  const metrics = useMemo(() => (data ? computeMetrics(data, period) : null), [data, period]);
  const years = useMemo(() => (data ? availableYears(data) : [period.year]), [data, period.year]);

  if (state.kind === "loading") {
    return (
      <main className="card-root">
        <div className="loading">
          <span className="spinner" aria-hidden />
          טוען את פעילות האומן…
        </div>
      </main>
    );
  }
  if (state.kind === "error" || !data || !metrics) {
    return (
      <main className="card-root">
        <div className="empty-state">
          <strong>אי אפשר להציג את הכרטיס</strong>
          <span>{state.kind === "error" ? state.message : ""}</span>
          {itemId && (
            <button className="btn btn-secondary" onClick={() => void refresh(itemId)}>
              נסו שוב
            </button>
          )}
        </div>
      </main>
    );
  }

  const periodTitle = period.month ? `${HEBREW_MONTHS[period.month - 1]} ${period.year}` : `שנת ${period.year}`;

  return (
    <main className="card-root">
      <header className="card-header">
        <div>
          <h1>פעילות האומן</h1>
          <p className="subtle">{data.artist.name}</p>
        </div>
        <div className="filters">
          <label>
            שנה
            <select value={period.year} onChange={(e) => setPeriod({ ...period, year: Number(e.target.value) })}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label>
            חודש
            <select
              value={period.month ?? ""}
              onChange={(e) => setPeriod({ ...period, month: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">הכול</option>
              {HEBREW_MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <MetricTiles metrics={metrics} onUpload={() => setUploadOpen(true)} />

      <section className="events">
        <h2>אירועים ב{periodTitle}</h2>
        <EventsTable rows={metrics.rows} feedbackEnabled={data.feedback.enabled} />
      </section>

      {uploadOpen && (
        <UploadDialog
          artistId={data.artist.id}
          artistName={data.artist.name}
          taxStatus={data.artist.taxStatus}
          invoices={metrics.uploadable}
          onClose={() => setUploadOpen(false)}
          onDone={(message) => {
            setUploadOpen(false);
            setToast(message);
            setTimeout(() => setToast(""), 6000);
            void refresh(data.artist.id);
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}
