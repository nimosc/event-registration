/**
 * לוחות ועמודות ב-Monday — עותק של הקבועים מ-src/lib/monday.ts באפליקציה הראשית.
 * האפליקציה הזו נפרסת לבד (Netlify), ולכן היא לא מייבאת מ-src/. כשמשנים עמודה שם,
 * לעדכן גם כאן.
 */

export const BOARDS = {
  ARTISTS: 5092847546,
  ORDERS: 5092847547,
  SUBITEMS: 5092847598,
  INVOICES: 5097191457,
} as const;

/** לוח האומנים */
export const ARTIST_COLUMNS = {
  TAX_STATUS: "color_mm1axnas", // סוג עוסק: מורשה / פטור
  /** קישור חוזר לרישומים (subitems) — "הגישו מועמדות לאירועים" */
  REGISTRATIONS_RELATION: "board_relation_mm3sn5me",
  /** קישור חוזר לבקשות התשלום — "בקשות תשלום" */
  INVOICES_RELATION: "board_relation_mm6t28de",
} as const;

/** לוח ההזמנות (האירועים) */
export const ORDER_COLUMNS = {
  DATE: "date_mm18mqn2",
  STATUS: "color_mm18ej76",
  LOCATION_TEXT: "text_mm1894y7", // מקום פעילות
  REGION: "dropdown_mm1q49dy", // מיקום בארץ
  UNIT_NAME: "text_mm44asw3", // שם הגדוד
} as const;

export const ORDER_STATUS_CANCELLED = "בוטל";

/** לוח הרישומים (subitems של ההזמנות) */
export const SUBITEM_COLUMNS = {
  ARTIST_RELATION: "board_relation_mm18r4da",
  ATTENDANCE: "color_mm18bjdk", // אישור הגעה: הגיע / לא הגיע / בוטל - ...
  CANDIDACY: "color_mm1q61p2", // אישור שיבוץ
  PARTICIPANT_TYPE: "color_mm3bjfvg", // סוג משתתף: אומן / ODT
  INVOICE_STATUS: "color_mm3pd8vf", // חשבונית: לא הוגשה / הוגשה בקשת תשלום / הוגשה
  INVOICE_RELATION: "board_relation_mm3shx2f", // קישור לבקשת התשלום
} as const;

export const CANDIDACY_APPROVED = "מועמדות אושרה";
export const ATTENDANCE_NO_SHOW = "לא הגיע";
/** תוויות ביטול בעמודת אישור הגעה (src/lib/cancellation.ts) */
export const CANCELLATION_LABELS = ["בוטל - 400 ₪", "בוטל - תשלום מלא", "בוטל - ללא תשלום"] as const;

export const SUBITEM_INVOICE_STATUS_SUBMITTED = "הוגשה";

/** לוח בקשות התשלום ("דרישת תשלום חדש") */
export const INVOICE_COLUMNS = {
  PAYMENT_STATUS: "status8", // סטטוס תשלום: בבדיקה / העבר לתשלום / נשלח לבנק / שולם / הסתיים הטיפול
  SUBMISSION_STATUS: "color_mm4699gb", // סטטוס הגשה
  ACTIVITY_MONTH: "date", // חודש פעילות (ה-1 בחודש)
  AMOUNT_REPORTED: "numeric_mm3ph0nj", // סכום שדווח
  AMOUNT_EXPECTED: "numbernt648wfm", // סכום מחושב
  AMOUNT_EXTRACTED: "numeric_mm3pvh20", // סכום שחולץ
  INVOICE_NUMBER: "text_mm3p1e0e",
  PAYMENT_REQUEST_NUMBER: "text_mm50g77q",
  ARTIST_RELATION: "board_relation_mm3pxdzs",
  ORDER_RELATION: "board_relation_mm3pnfdw",
  ORDER_IDS_JSON: "text_mm3ptnez",
  ACCOUNTING_FILE: "file_mm3s4kna", // מסמך חשבונאי (קבלה / חשבונית מס קבלה)
  EVENT_DATES: "text_mm9mee2z", // DD.MM.YYYY, ...
  MATCH_STATUS: "color_mm50n91j",
  FILE_STATUS: "color_mm7bg02t",
  PENDING_BLOB: "text_mm7b4e73",
} as const;

export const INVOICE_SUBMISSION_STATUS = {
  PAYMENT_REQUEST: "הוגשה בקשת תשלום",
  ACCOUNTING: "הוגש מסמך חשבונאי",
} as const;

export const INVOICE_MATCH_STATUS = {
  RECEIPT_DIFFERENT: "קבלה שונה מהבקשת תשלום",
  NEEDS_REVIEW: "לבדיקה",
} as const;

export const INVOICE_FILE_STATUS_ATTACHED = "מצורף";

/**
 * ===== החלטות פתוחות מול נשימה — ברירות מחדל, קל לשנות כאן =====
 *
 * "שולם" בכרטיס: רק בקשות שסטטוס התשלום שלהן אחד מאלה.
 * (לא נחשב "שולם": "נשלח לבנק", "העבר לתשלום", "בבדיקה", "הסתיים הטיפול",
 *  וגם לא בקשה שהגיע מועד התשלום שלה לפי שוטף +60.)
 */
export const PAID_PAYMENT_STATUSES: readonly string[] = ["שולם"];
