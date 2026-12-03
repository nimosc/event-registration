import type { EventRow } from "../../shared/metrics";
import { shortDate } from "../../shared/format";
import { openItem } from "../mondayClient";

interface Props {
  rows: EventRow[];
  feedbackEnabled: boolean;
}

export function EventsTable({ rows, feedbackEnabled }: Props) {
  if (rows.length === 0) {
    return <div className="empty-table">אין אירועים שהתקיימו בתקופה הזו.</div>;
  }
  return (
    <div className="table-wrap">
      <table className="events-table">
        <thead>
          <tr>
            <th>תאריך</th>
            <th>אירוע</th>
            <th>מקום</th>
            <th>תפקיד</th>
            <th>תשלום</th>
            {feedbackEnabled && <th>משוב</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.reg.subitemId} className={row.counted ? "" : "row-muted"}>
              <td className="nowrap">{shortDate(row.reg.date)}</td>
              <td>
                {row.reg.eventName}
                {row.note && <span className="row-note">{row.note}</span>}
              </td>
              <td>{row.reg.location || "—"}</td>
              <td>{row.role}</td>
              <td className="status-cell">
                <span className={`status status-${row.payment.tone}`}>{row.payment.label}</span>
              </td>
              {feedbackEnabled && (
                <td className="nowrap">
                  {row.feedback.kind === "filled" ? (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => row.feedback.kind === "filled" && openItem(row.feedback.itemId, row.feedback.url)}
                    >
                      מולא ↗
                    </button>
                  ) : row.feedback.kind === "missing" ? (
                    <span className="feedback-missing">לא מולא</span>
                  ) : row.feedback.kind === "not-required" ? (
                    <span className="muted">{row.feedback.label}</span>
                  ) : null}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
