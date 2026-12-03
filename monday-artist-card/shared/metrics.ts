/**
 * חישוב המדדים של כרטיס האומן — מודול טהור, משמש גם את המסך וגם את סקריפט הבדיקה.
 *
 * כל המדדים משויכים לשנה/חודש לפי תאריך האירוע (אפיון 4.0, סעיף 2.4):
 * - רישום → תאריך ההזמנה.
 * - בקשת תשלום → "חודש פעילות" שלה (בקשה היא תמיד לחודש פעילות אחד; נבדק על כל הלוח
 *   ב-03.12.2026: אין בקשה שתאריכי האירועים שלה חוצים חודשים). בלי חודש פעילות →
 *   תאריך האירוע הראשון שבבקשה.
 */
import {
  ATTENDANCE_NO_SHOW,
  CANCELLATION_LABELS,
  CANDIDACY_APPROVED,
  INVOICE_SUBMISSION_STATUS,
  ORDER_STATUS_CANCELLED,
  PAID_PAYMENT_STATUSES,
} from "./config";
import type { CardData, CardInvoice, CardRegistration, Period } from "./types";

export function inPeriod(date: string, period: Period): boolean {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  if (!m) return false;
  if (Number(m[1]) !== period.year) return false;
  return period.month == null || Number(m[2]) === period.month;
}

export function invoicePeriodDate(inv: CardInvoice): string {
  if (/^\d{4}-\d{2}/.test(inv.activityDate)) return inv.activityDate;
  return [...inv.eventDates].sort()[0] ?? "";
}

/** הסכום שנחשב כ"שולם": הסכום שהאומן דיווח בבקשה, ואם חסר — הסכום המחושב */
export function invoiceAmount(inv: CardInvoice): number {
  return inv.amountReported ?? inv.amountExpected ?? 0;
}

export function isPaid(inv: CardInvoice): boolean {
  return PAID_PAYMENT_STATUSES.includes(inv.paymentStatus.trim());
}

/** שולם ועדיין לא הוגש עליו מסמך חשבונאי (אין קובץ בעמודת "מסמך חשבונאי") */
export function isOwedDocument(inv: CardInvoice): boolean {
  return isPaid(inv) && !inv.hasAccountingFile;
}

/** אפשר להעלות עליה מסמך בשם האומן: בקשת תשלום שעוד אין לה מסמך חשבונאי */
export function isOpenForAccountingUpload(inv: CardInvoice): boolean {
  return !inv.hasAccountingFile && inv.submissionStatus.trim() === INVOICE_SUBMISSION_STATUS.PAYMENT_REQUEST;
}

export function isCancellation(attendance: string): boolean {
  return (CANCELLATION_LABELS as readonly string[]).includes(attendance.trim());
}

export function hasTakenPlace(reg: CardRegistration, today: string): boolean {
  return Boolean(reg.date) && reg.date < today;
}

/** רישום מאושר לאירוע שכבר עבר (נכלל בטבלה, גם אם בוטל / לא הגיע) */
export function isPastApproved(reg: CardRegistration, today: string): boolean {
  return reg.candidacy.trim() === CANDIDACY_APPROVED && hasTakenPlace(reg, today);
}

/** "פעילות": מועמדות אושרה, האירוע התקיים, לא בוטל ולא סומן "לא הגיע" */
export function isActivity(reg: CardRegistration, today: string): boolean {
  if (!isPastApproved(reg, today)) return false;
  if (reg.orderStatus.trim() === ORDER_STATUS_CANCELLED) return false;
  const att = reg.attendance.trim();
  return att !== ATTENDANCE_NO_SHOW && !isCancellation(att);
}

export function requiresFeedback(reg: CardRegistration, data: CardData): boolean {
  if (!data.feedback.enabled) return false;
  if (!isActivity(reg, data.today)) return false;
  return !data.feedback.startDate || reg.date >= data.feedback.startDate;
}

export function findInvoiceForRegistration(reg: CardRegistration, invoices: CardInvoice[]): CardInvoice | null {
  const linked = invoices.find((inv) => reg.invoiceIds.includes(inv.id));
  if (linked) return linked;
  const byOrder = invoices.find((inv) => inv.orderIds.includes(reg.orderId));
  if (byOrder) return byOrder;
  // "בקשה לבדיקה" (הגשה ידנית) לא מקושרת להזמנות — היא מכסה את חודש הפעילות שלה.
  // בקשה שמפרטת הזמנות אחרות לא נחשבת כמכסה את האירוע הזה.
  const month = reg.date.slice(0, 7);
  return invoices.find((inv) => inv.orderIds.length === 0 && invoicePeriodDate(inv).slice(0, 7) === month) ?? null;
}

export type PaymentTone = "done" | "working" | "stuck" | "neutral";

export function paymentLabel(reg: CardRegistration, invoices: CardInvoice[]): { label: string; tone: PaymentTone } {
  const inv = findInvoiceForRegistration(reg, invoices);
  if (!inv) {
    if (reg.attendance.trim() === "בוטל - ללא תשלום" || reg.attendance.trim() === ATTENDANCE_NO_SHOW) {
      return { label: "—", tone: "neutral" };
    }
    return { label: "טרם הוגשה בקשה", tone: "neutral" };
  }
  const status = inv.paymentStatus.trim() || inv.submissionStatus.trim() || "הוגשה בקשה";
  if (isPaid(inv)) return { label: status, tone: "done" };
  if (status === "בבדיקה") return { label: status, tone: "stuck" };
  return { label: status, tone: "working" };
}

export type FeedbackCell =
  | { kind: "hidden" }
  | { kind: "not-required"; label: string }
  | { kind: "filled"; itemId: string; url: string }
  | { kind: "missing" };

export function feedbackCell(reg: CardRegistration, data: CardData): FeedbackCell {
  if (!data.feedback.enabled) return { kind: "hidden" };
  if (!isActivity(reg, data.today)) return { kind: "not-required", label: "—" };
  if (data.feedback.startDate && reg.date < data.feedback.startDate) {
    return { kind: "not-required", label: "לפני המשובים" };
  }
  const first = reg.feedbackItemIds[0];
  if (first) return { kind: "filled", itemId: first, url: `${data.feedback.boardUrl}${first}` };
  return { kind: "missing" };
}

export interface EventRow {
  reg: CardRegistration;
  /** "ODT" / "אומן" / "מנחה מוביל" */
  role: string;
  /** הערה כשהרישום לא נספר כפעילות (ביטול / לא הגיע) */
  note: string;
  counted: boolean;
  payment: { label: string; tone: PaymentTone };
  feedback: FeedbackCell;
}

export interface CardMetrics {
  paid: { amount: number; requests: number };
  owed: { amount: number; requests: number; months: number; invoices: CardInvoice[] };
  activities: number;
  lastEvent: { date: string; name: string; location: string } | null;
  feedback: { enabled: boolean; filled: number; required: number };
  rows: EventRow[];
  /** בקשות תשלום שאפשר להעלות עליהן מסמך בשם האומן (בלי קשר לתקופה) */
  uploadable: CardInvoice[];
}

export function computeMetrics(data: CardData, period: Period): CardMetrics {
  const invoicesInPeriod = data.invoices.filter((inv) => inPeriod(invoicePeriodDate(inv), period));
  const paidInvoices = invoicesInPeriod.filter(isPaid);
  const owedInvoices = invoicesInPeriod.filter(isOwedDocument);

  const pastApproved = data.registrations
    .filter((r) => isPastApproved(r, data.today) && inPeriod(r.date, period))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const activities = pastApproved.filter((r) => isActivity(r, data.today));
  const last = activities[0] ?? null;

  const feedbackRequired = activities.filter((r) => requiresFeedback(r, data));

  const rows: EventRow[] = pastApproved.map((reg) => {
    const counted = isActivity(reg, data.today);
    let note = "";
    if (reg.orderStatus.trim() === ORDER_STATUS_CANCELLED) note = "האירוע בוטל";
    else if (isCancellation(reg.attendance)) note = reg.attendance.trim();
    else if (reg.attendance.trim() === ATTENDANCE_NO_SHOW) note = ATTENDANCE_NO_SHOW;
    return {
      reg,
      role: reg.isLead ? "מנחה מוביל" : reg.participantType.trim() || "אומן",
      note,
      counted,
      payment: paymentLabel(reg, data.invoices),
      feedback: feedbackCell(reg, data),
    };
  });

  const uploadable = data.invoices
    .filter(isOpenForAccountingUpload)
    .sort((a, b) => {
      const owedDiff = Number(isPaid(b)) - Number(isPaid(a));
      if (owedDiff) return owedDiff;
      return invoicePeriodDate(a) < invoicePeriodDate(b) ? -1 : 1;
    });

  return {
    paid: { amount: sum(paidInvoices.map(invoiceAmount)), requests: paidInvoices.length },
    owed: {
      amount: sum(owedInvoices.map(invoiceAmount)),
      requests: owedInvoices.length,
      months: new Set(owedInvoices.map((i) => invoicePeriodDate(i).slice(0, 7))).size,
      invoices: owedInvoices,
    },
    activities: activities.length,
    lastEvent: last ? { date: last.date, name: last.eventName, location: last.location } : null,
    feedback: {
      enabled: data.feedback.enabled,
      filled: feedbackRequired.filter((r) => r.feedbackItemIds.length > 0).length,
      required: feedbackRequired.length,
    },
    rows,
    uploadable,
  };
}

/** השנים שיש בהן נתונים, ותמיד גם השנה הנוכחית — מהחדשה לישנה */
export function availableYears(data: CardData): number[] {
  const years = new Set<number>([Number(data.today.slice(0, 4))]);
  for (const r of data.registrations) if (r.date) years.add(Number(r.date.slice(0, 4)));
  for (const inv of data.invoices) {
    const d = invoicePeriodDate(inv);
    if (d) years.add(Number(d.slice(0, 4)));
  }
  return [...years].filter((y) => y > 2000).sort((a, b) => b - a);
}

function sum(values: number[]): number {
  return Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
}
