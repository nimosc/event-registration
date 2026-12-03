import type { CardMetrics } from "../../shared/metrics";
import { ils, shortDate } from "../../shared/format";

interface Props {
  metrics: CardMetrics;
  onUpload: () => void;
}

export function MetricTiles({ metrics, onUpload }: Props) {
  const { paid, owed, activities, lastEvent, feedback, uploadable } = metrics;
  return (
    <section className="tiles" aria-label="מדדים">
      <article className="tile">
        <span className="tile-label">שולם לאומן</span>
        <span className="tile-value">{ils(paid.amount)}</span>
        <span className="tile-sub">{paid.requests === 1 ? "בקשת תשלום אחת" : `${paid.requests} בקשות תשלום`}</span>
      </article>

      <article className={`tile ${owed.requests > 0 ? "tile-alert" : ""}`}>
        <span className="tile-label">חייב חשבונית / קבלה</span>
        <span className="tile-value">{ils(owed.amount)}</span>
        <span className="tile-sub">
          {owed.requests === 0 ? "אין חוב פתוח" : owed.months === 1 ? "חודש אחד" : `${owed.months} חודשים`}
          {uploadable.length > 0 && (
            <>
              {" · "}
              <button type="button" className="link-btn" onClick={onUpload}>
                העלאת מסמך
              </button>
            </>
          )}
        </span>
      </article>

      <article className="tile">
        <span className="tile-label">פעילויות</span>
        <span className="tile-value">{activities}</span>
        <span className="tile-sub">אירועים שהתקיימו</span>
      </article>

      <article className="tile">
        <span className="tile-label">אירוע אחרון</span>
        <span className="tile-value">{lastEvent ? shortDate(lastEvent.date) : "—"}</span>
        <span className="tile-sub" title={lastEvent ? `${lastEvent.name}, ${lastEvent.location}` : undefined}>
          {lastEvent ? [lastEvent.name, lastEvent.location].filter(Boolean).join(", ") : "אין אירועים בתקופה"}
        </span>
      </article>

      {feedback.enabled && (
        <article className="tile">
          <span className="tile-label">משובים</span>
          <span className="tile-value">
            {feedback.filled} <small>מתוך {feedback.required}</small>
          </span>
          <span className="tile-sub">מאז עליית המשובים</span>
        </article>
      )}

      <article className="tile tile-placeholder">
        <span className="tile-label">הכשרות</span>
        <span className="tile-value muted">בשלב הבא</span>
        <span className="tile-sub">&nbsp;</span>
      </article>
    </section>
  );
}
