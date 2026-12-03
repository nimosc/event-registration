import { useEffect, useRef, useState } from "react";
import type { CardInvoice } from "../../shared/types";
import { invoiceAmount, invoicePeriodDate, isPaid } from "../../shared/metrics";
import { ils, monthLabel } from "../../shared/format";
import { extractDocument, uploadDocument, type Extracted } from "../api";

interface Props {
  artistId: string;
  artistName: string;
  taxStatus: string;
  invoices: CardInvoice[];
  onClose: () => void;
  onDone: (message: string) => void;
}

const MAX_BYTES = 4 * 1024 * 1024;

/** תמונה גדולה → JPEG מוקטן, כדי לעבור את מגבלת 4MB */
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= MAX_BYTES * 0.9) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}

const DOC_TYPE_LABEL: Record<string, string> = {
  receipt: "קבלה / חשבונית מס קבלה",
  payment_request: "בקשת תשלום / חשבונית",
  other: "לא מסמך פיננסי",
};

export function UploadDialog({ artistId, artistName, taxStatus, invoices, onClose, onDone }: Props) {
  const docLabel = taxStatus === "פטור" ? "קבלה" : taxStatus === "מורשה" ? "חשבונית מס קבלה" : "מסמך חשבונאי";
  const [invoiceId, setInvoiceId] = useState(invoices[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [checking, setChecking] = useState(false);
  const [extracted, setExtracted] = useState<Extracted | null>(null);
  const [token, setToken] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !submitting && onClose();
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  const selected = invoices.find((i) => i.id === invoiceId);

  async function chooseFile(raw: File | undefined) {
    setError("");
    setExtracted(null);
    setToken("");
    setFile(null);
    if (!raw) return;
    try {
      const prepared = await shrinkImage(raw);
      if (prepared.size > MAX_BYTES) {
        setError("הקובץ גדול מ-4MB. אפשר לשמור כ-PDF קטן יותר או לצלם שוב.");
        return;
      }
      setFile(prepared);
      setChecking(true);
      const res = await extractDocument(prepared);
      setToken(res.token);
      setExtracted(res.extracted);
      if (res.extracted?.receiptNumber && !invoiceNumber) setInvoiceNumber(res.extracted.receiptNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : "בדיקת הקובץ נכשלה");
      setFile(null);
    } finally {
      setChecking(false);
    }
  }

  async function submit() {
    if (!file || !selected || !token) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await uploadDocument({ file, artistId, invoiceId: selected.id, invoiceNumber, extractionToken: token });
      onDone(
        `${res.documentLabel} נרשמה על בקשת ${monthLabel(invoicePeriodDate(selected))}` +
          (res.flagged ? ` (סומנה "${res.flagged}")` : "")
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "ההעלאה נכשלה");
      setSubmitting(false);
    }
  }

  const amountMismatch =
    extracted?.amount != null && selected && Math.abs(extracted.amount - invoiceAmount(selected)) > 0.009;
  const wrongType = extracted?.documentType === "payment_request" || extracted?.documentType === "other";

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !submitting && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="upload-title" tabIndex={-1} ref={dialogRef}>
        <header className="dialog-header">
          <h2 id="upload-title">העלאת {docLabel} בשם {artistName}</h2>
          <button type="button" className="icon-btn" aria-label="סגירה" onClick={onClose} disabled={submitting}>
            ✕
          </button>
        </header>

        {invoices.length === 0 ? (
          <p className="subtle">אין בקשות תשלום פתוחות שמחכות למסמך חשבונאי.</p>
        ) : (
          <>
            <fieldset className="field">
              <legend>בקשת התשלום</legend>
              <div className="invoice-options">
                {invoices.map((inv) => (
                  <label key={inv.id} className={`invoice-option ${inv.id === invoiceId ? "selected" : ""}`}>
                    <input
                      type="radio"
                      name="invoice"
                      value={inv.id}
                      checked={inv.id === invoiceId}
                      onChange={() => setInvoiceId(inv.id)}
                      disabled={submitting}
                    />
                    <span className="invoice-month">{monthLabel(invoicePeriodDate(inv))}</span>
                    <span>{ils(invoiceAmount(inv))}</span>
                    <span className={`status status-${isPaid(inv) ? "done" : "working"} status-small`}>
                      {inv.paymentStatus || "—"}
                    </span>
                    {isPaid(inv) && <span className="owed-tag">חוב פתוח</span>}
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="field">
              <span className="field-label">הקובץ (PDF או תמונה)</span>
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => void chooseFile(e.target.files?.[0])}
                disabled={submitting}
              />
            </label>

            {checking && (
              <div className="check-box">
                <span className="spinner" aria-hidden /> בודקים את המסמך…
              </div>
            )}
            {!checking && file && token && (
              <div className={`check-box ${wrongType ? "check-bad" : amountMismatch ? "check-warn" : ""}`}>
                {extracted ? (
                  <>
                    <div>
                      סוג המסמך: <strong>{extracted.documentType ? DOC_TYPE_LABEL[extracted.documentType] : "לא זוהה"}</strong>
                    </div>
                    <div>
                      מספר: <strong>{extracted.receiptNumber || "לא זוהה"}</strong> · סכום:{" "}
                      <strong>{extracted.amount != null ? ils(extracted.amount) : "לא זוהה"}</strong>
                    </div>
                    {wrongType && <div>זה לא נראה כמו {docLabel}. ההעלאה תיחסם.</div>}
                    {!wrongType && amountMismatch && (
                      <div>הסכום שונה מבקשת התשלום. אפשר להעלות, והבקשה תסומן לבדיקה.</div>
                    )}
                  </>
                ) : (
                  <div>בדיקה אוטומטית לא זמינה כרגע. אפשר להעלות, והבקשה תסומן "לבדיקה".</div>
                )}
              </div>
            )}

            <label className="field">
              <span className="field-label">מספר {docLabel}</span>
              <input
                type="text"
                className="text-input"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                disabled={submitting}
                inputMode="numeric"
              />
            </label>
          </>
        )}

        {error && <div className="error-box">{error}</div>}

        <footer className="dialog-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            ביטול
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void submit()}
            disabled={!file || !token || !selected || !invoiceNumber.trim() || checking || submitting || wrongType}
          >
            {submitting ? "מעלים…" : "העלאה"}
          </button>
        </footer>
        <p className="fine-print">המסמך נרשם על בקשת התשלום כאילו האומן העלה אותו, ונרשם עדכון בבקשה עם שם המעלה.</p>
      </div>
    </div>
  );
}
