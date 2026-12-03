/** הנתונים הגולמיים של אומן אחד, כפי שהשרת מחזיר לכרטיס (כל התקופות). */

export interface CardRegistration {
  subitemId: string;
  orderId: string;
  /** שם האירוע (שם ההזמנה בלי התאריך) */
  eventName: string;
  location: string;
  /** YYYY-MM-DD, ריק אם להזמנה אין תאריך */
  date: string;
  orderStatus: string;
  candidacy: string;
  attendance: string;
  /** אומן / ODT */
  participantType: string;
  /** מנחה מוביל — רק כשעמודת הסימון קיימת (רכיב 1) */
  isLead: boolean;
  /** בקשות התשלום שמקושרות לרישום (עמודת הקישור ברישום) */
  invoiceIds: string[];
  /** שורות המשוב שמקושרות לרישום (רכיב 1); ריק כשאין */
  feedbackItemIds: string[];
}

export interface CardInvoice {
  id: string;
  name: string;
  paymentStatus: string;
  submissionStatus: string;
  /** "חודש פעילות", YYYY-MM-DD (ה-1 בחודש) */
  activityDate: string;
  /** תאריכי האירועים שבבקשה, YYYY-MM-DD */
  eventDates: string[];
  amountReported: number | null;
  amountExpected: number | null;
  hasAccountingFile: boolean;
  orderIds: string[];
  invoiceNumber: string;
  paymentRequestNumber: string;
}

export interface CardData {
  artist: { id: string; name: string; taxStatus: string };
  registrations: CardRegistration[];
  invoices: CardInvoice[];
  feedback: {
    enabled: boolean;
    /** YYYY-MM-DD — מאז מתי נדרש משוב; ריק = מכל האירועים */
    startDate: string;
    /** בסיס לקישור לשורת משוב: https://<slug>.monday.com/boards/<id>/pulses/ */
    boardUrl: string;
  };
  /** היום לפי שעון ישראל, YYYY-MM-DD — בסיס ל"כבר התקיים" */
  today: string;
  accountSlug: string;
}

export interface Period {
  year: number;
  /** 1-12, או null = כל השנה */
  month: number | null;
}
