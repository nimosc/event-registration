export const HEBREW_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

/** 2026-11-12 → 12.11.26 */
export function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1].slice(2)}` : "—";
}

/** 2026-11-01 → נובמבר 2026 */
export function monthLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  return m ? `${HEBREW_MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—";
}

export function ils(amount: number): string {
  return `₪${amount.toLocaleString("he-IL", { maximumFractionDigits: 2 })}`;
}
