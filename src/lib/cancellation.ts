/**
 * מדיניות ביטולים — פיצוי לאומנים ול-ODT כשעמותת נשימה מבטלת.
 *
 * לפי נוהל העמותה (פורסם לאמנים 2026-12-01; חל על ביטולים מעכשיו):
 * - מי מבטל: העמותה (ביטול האירוע כולו, או ביטול השתתפות של אומן בודד).
 * - ביטול ביום הפעילות עצמו: תשלום מלא (כמו הופעה רגילה).
 * - ביטול בתוך 48 השעות שלפני הפעילות (לא ביום הפעילות): 400 ₪.
 * - ביטול מוקדם יותר מ-48 שעות: ללא תשלום.
 * - 400 ₪ זהה לעוסק פטור ולעוסק מורשה, וחל גם על ODT.
 *
 * הדרגה נשמרת כסטטוס על ההרשמה ברגע הביטול, ולכן ביטולים קודמים (שנקבעו לפי הכלל הקודם:
 * 24 השעות האחרונות = תשלום מלא) לא משתנים. הכלל כאן רק מציע דרגה לביטול חדש.
 *
 * הסטטוס נשמר בעמודת "אישור הגעה" של ההרשמה (color_mm18bjdk) לצד "הגיע"/"לא הגיע",
 * והתווית ב-Monday היא גם הערך הפנימי (מיפוי passthrough).
 *
 * מודול טהור — נטען גם בלקוח וגם בשרת.
 */

export type CancellationTier = "paid400" | "full" | "none";

export const CANCELLATION_COMPENSATION_ILS = 400;

export const CANCELLATION_LABELS: Record<CancellationTier, string> = {
  paid400: "בוטל - 400 ₪",
  full: "בוטל - תשלום מלא",
  none: "בוטל - ללא תשלום",
};

export const CANCELLATION_DESCRIPTIONS: Record<CancellationTier, string> = {
  paid400: "בוטל עד 48 שעות לפני האירוע",
  full: "בוטל ביום האירוע",
  none: "בוטל יותר מ-48 שעות לפני האירוע",
};

export const CANCELLATION_TIERS: CancellationTier[] = ["paid400", "full", "none"];

export function isCancellationTier(value: unknown): value is CancellationTier {
  return value === "paid400" || value === "full" || value === "none";
}

/** סטטוס אישור הגעה → דרגת ביטול, או null אם זה לא ביטול */
export function cancellationTierOf(attendanceStatus: string | null | undefined): CancellationTier | null {
  const s = (attendanceStatus ?? "").trim();
  for (const tier of CANCELLATION_TIERS) {
    if (CANCELLATION_LABELS[tier] === s) return tier;
  }
  return null;
}

export function isCancelledAttendance(attendanceStatus: string | null | undefined): boolean {
  return cancellationTierOf(attendanceStatus) !== null;
}

/** ביטול שמזכה בתשלום (400 או מלא) — נשאר זכאי לחשבונית */
export function isPaidCancellation(attendanceStatus: string | null | undefined): boolean {
  const tier = cancellationTierOf(attendanceStatus);
  return tier === "paid400" || tier === "full";
}

/**
 * כמה משלמים על הרשמה אחת לפי סטטוס אישור ההגעה.
 * fullAmount = התעריף הרגיל (850 פטור / 1,000 מורשה).
 */
export function payoutForAttendance(attendanceStatus: string | null | undefined, fullAmount: number): number {
  const tier = cancellationTierOf(attendanceStatus);
  if (tier === "paid400") return CANCELLATION_COMPENSATION_ILS;
  if (tier === "none") return 0;
  return fullAmount;
}

/** שעת התחלה מתוך "שעות פעילות" (למשל "10:30-14:30"); null אם לא ניתן לפענח */
function parseStartTime(activityHours: string | null | undefined): { h: number; m: number } | null {
  const match = (activityHours ?? "").match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return { h, m };
}

/**
 * הצעת דרגה לפי הזמן שנותר עד תחילת האירוע. מחושב בזמן המקומי של הדפדפן
 * (המנהלים בישראל). בלי שעת התחלה — מניחים 00:00 של יום האירוע (שמרני לטובת האומן
 * פחות; המנהל יכול לשנות).
 */
export function suggestCancellationTier(
  eventDate: string,
  activityHours: string | null | undefined,
  now: Date = new Date()
): { tier: CancellationTier; hoursUntilStart: number } | null {
  const dateMatch = (eventDate ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) return null;
  const start = parseStartTime(activityHours) ?? { h: 0, m: 0 };
  const startsAt = new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    start.h,
    start.m
  );
  const hoursUntilStart = (startsAt.getTime() - now.getTime()) / 3_600_000;
  // ביום האירוע עצמו (או אחריו) — תשלום מלא; עד 48 שעות לפני — 400 ₪; מוקדם יותר — ללא תשלום
  const isEventDayOrLater =
    now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate() >=
    Number(dateMatch[1]) * 10000 + Number(dateMatch[2]) * 100 + Number(dateMatch[3]);
  const tier: CancellationTier = isEventDayOrLater ? "full" : hoursUntilStart > 48 ? "none" : "paid400";
  return { tier, hoursUntilStart };
}
