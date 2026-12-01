import { isCancelledAttendance, isPaidCancellation } from "./cancellation";
import { isSubitemInvoiceBlocked } from "@/lib/invoiceDocuments";

export const INVOICE_MONTH_NOT_CLOSED_ERROR =
  "ניתן להגיש חשבונית לחודש רק לאחר סיום החודש";

export function parseInvoiceMonthKey(value: string): string {
  const match = value.trim().match(/^(\d{4})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}` : "";
}

export function isInvoiceMonthClosedForSubmission(
  monthKey: string,
  now: Date = new Date()
): boolean {
  const match = monthKey.trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12) return false;
  const firstDayOfNextMonth = new Date(year, month, 1);
  return now >= firstDayOfNextMonth;
}

export function getLatestClosedMonthKey(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** תנאי התשלום של המערכת: שוטף +60 */
export const PAYMENT_TERMS_DAYS = 60;

/** הגשה בזמן = עד היום הזה (כולל) בחודש שאחרי חודש הפעילות */
export const SUBMISSION_DEADLINE_DAY = 10;

/** רגע (ISO) → YYYY-MM-DD לפי שעון ישראל; null אם לא תקין */
export function israelDateKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // en-CA מחזיר YYYY-MM-DD
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
}

/** מפתח חודש YYYY-MM → המועד האחרון להגשה בזמן (YYYY-MM-DD), ה-10 בחודש שאחריו */
export function getSubmissionDeadlineDateKey(monthKey: string): string | null {
  const match = parseInvoiceMonthKey(monthKey).match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(SUBMISSION_DEADLINE_DAY).padStart(2, "0")}`;
}

/**
 * האם בקשת התשלום הוגשה באיחור (אחרי ה-10 בחודש שאחרי חודש הפעילות, שעון ישראל).
 * בלי תאריך הגשה — נחשבת בזמן (התנהגות קודמת).
 */
export function isLateSubmission(invoiceDate: string, submittedAt?: string | null): boolean {
  const submitted = israelDateKey(submittedAt);
  const deadline = getSubmissionDeadlineDateKey(invoiceDate);
  if (!submitted || !deadline) return false;
  return submitted > deadline;
}

/**
 * מועד התשלום של בקשת תשלום — שוטף +60 (הוחלט מול העמותה, TERA 2026-12-01):
 * - הוגשה עד ה-10 בחודש שאחרי חודש הפעילות → 60 יום מסוף חודש הפעילות.
 * - הוגשה אחרי זה (בכל גודל איחור) → 60 יום מסוף החודש שבו הוגשה.
 * לדוגמה, פעילות בנובמבר: עד 10.12 → סוף ינואר; 12.12 → סוף פברואר; 15.2 → סוף אפריל.
 * הקבוצה בלוח החשבוניות נשארת לפי חודש הפעילות — רק מועד התשלום זז.
 */
export function getPaymentDueDate(
  invoiceDate: string,
  submittedAt?: string | null
): Date | null {
  const activityMonth = parseInvoiceMonthKey(invoiceDate);
  const baseMonth = isLateSubmission(invoiceDate, submittedAt)
    ? parseInvoiceMonthKey(israelDateKey(submittedAt) || "")
    : activityMonth;
  const match = baseMonth.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  // שוטף +60 = סוף החודש השני שאחרי חודש הבסיס (כמו בדוגמאות בנוהל: נובמבר → סוף ינואר).
  // new Date(year, month + 2, 0) — היום האחרון של חודש הבסיס + 2
  return new Date(year, month + PAYMENT_TERMS_DAYS / 30, 0);
}

/**
 * שוטף +60: בקשת תשלום נחשבת ששולמה כשהגיע מועד התשלום שלה (getPaymentDueDate).
 * מקבלת תאריך חשבונית (YYYY-MM-DD או מפתח חודש YYYY-MM) ואת רגע ההגשה, אם ידוע.
 */
export function isPaymentRequestConsideredPaid(
  invoiceDate: string,
  now: Date = new Date(),
  submittedAt?: string | null
): boolean {
  const due = getPaymentDueDate(invoiceDate, submittedAt);
  return due !== null && now >= due;
}

export function getInvoiceMonthSubmissionError(
  monthKey: string,
  now: Date = new Date()
): string | null {
  if (!parseInvoiceMonthKey(monthKey)) {
    return "חסר חודש להגשה";
  }
  if (!isInvoiceMonthClosedForSubmission(monthKey, now)) {
    return INVOICE_MONTH_NOT_CLOSED_ERROR;
  }
  return null;
}

export interface InvoiceEligibilityInput {
  candidacyStatus?: string | null;
  attendanceStatus?: string | null;
  invoiceStatus?: string | null;
  /**
   * האם קיימת בלוח החשבוניות רשומה עבור ההרשמה הזו.
   * false = הסטטוס "הוגשה" על הסאב-אייטם הוא שריד של חשבונית שנמחקה — החודש פתוח להגשה מחדש.
   * undefined = לא נבדק — הסטטוס לבדו חוסם (ההתנהגות הישנה).
   */
  hasExistingInvoice?: boolean;
}

/**
 * לוח החשבוניות הוא מקור האמת: סטטוס "הוגשה" על הסאב-אייטם חוסם רק כל עוד
 * החשבונית שעבורה נכתב עדיין קיימת. מחיקה של החשבונית מהלוח פותחת את ההגשה מחדש.
 */
export function isSubitemInvoiceEffectivelyBlocked(
  invoiceStatus: string | null | undefined,
  hasExistingInvoice?: boolean
): boolean {
  if (!isSubitemInvoiceBlocked(invoiceStatus?.trim() || "")) return false;
  return hasExistingInvoice !== false;
}

export function isInvoiceStatusEligible(input: InvoiceEligibilityInput): boolean {
  const candidacyStatus = input.candidacyStatus?.trim() || "";
  const attendanceStatus = input.attendanceStatus?.trim() || "";

  if (candidacyStatus !== "מאושר") return false;
  if (attendanceStatus === "נדחה") return false;
  // ביטול בתשלום (400 ₪ / מלא) — זכאי לחשבונית; ביטול ללא תשלום — לא
  if (isCancelledAttendance(attendanceStatus)) return isPaidCancellation(attendanceStatus);

  return attendanceStatus === "" || attendanceStatus === "מאושר";
}

export function canSubmitInvoice(input: InvoiceEligibilityInput): boolean {
  return (
    isInvoiceStatusEligible(input) &&
    !isSubitemInvoiceEffectivelyBlocked(input.invoiceStatus, input.hasExistingInvoice)
  );
}
