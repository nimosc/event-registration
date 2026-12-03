/**
 * גישה ל-Monday API בצד השרת (Netlify Functions וסקריפט הבדיקה).
 * הקריאה עם MONDAY_API_TOKEN (הטוקן של החשבון), לא עם הטוקן של המשתמש.
 */
import {
  ARTIST_COLUMNS,
  BOARDS,
  INVOICE_COLUMNS,
  ORDER_COLUMNS,
  SUBITEM_COLUMNS,
} from "../shared/config";
import type { CardData, CardInvoice, CardRegistration } from "../shared/types";

const API_URL = "https://api.monday.com/v2";
const API_VERSION = "2024-10";

export interface ServerEnv {
  MONDAY_API_TOKEN?: string;
  /** עמודת הקישור ברישום ללוח המשובים (רכיב 1). ריק = הכרטיס בלי משובים */
  FEEDBACK_SUBITEM_RELATION_COLUMN_ID?: string;
  /** לוח משובי המנחים (רכיב 1) — לקישור לשורת המשוב */
  FEEDBACK_BOARD_ID?: string;
  /** YYYY-MM-DD — מאז מתי נדרש משוב */
  FEEDBACK_START_DATE?: string;
  /** עמודת checkbox "מנחה מוביל" ברישום (רכיב 1). ריק = לא מוצג */
  SUBITEM_LEAD_COLUMN_ID?: string;
}

function token(env: ServerEnv): string {
  const t = env.MONDAY_API_TOKEN?.trim();
  if (!t) throw new Error("MONDAY_API_TOKEN is not set");
  return t.startsWith("Bearer ") ? t : `Bearer ${t}`;
}

export async function mondayQuery<T>(env: ServerEnv, query: string, variables?: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: token(env), "API-Version": API_VERSION },
      body: JSON.stringify(variables ? { query, variables } : { query }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Monday API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { data: T; errors?: { message: string }[] };
    if (json.errors?.length) throw new Error(`Monday GraphQL: ${json.errors.map((e) => e.message).join(", ")}`);
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

interface ColumnValue {
  id: string;
  text: string | null;
  value: string | null;
  linked_item_ids?: string[];
}
interface RawItem {
  id: string;
  name: string;
  board?: { id: string };
  parent_item?: { id: string } | null;
  column_values: ColumnValue[];
}

const CV_FIELDS = `id text value ... on BoardRelationValue { linked_item_ids }`;

function col(item: RawItem, id: string): ColumnValue | undefined {
  return item.column_values.find((c) => c.id === id);
}
function text(item: RawItem, id: string): string {
  return col(item, id)?.text?.trim() ?? "";
}
function linked(item: RawItem, id: string): string[] {
  return (col(item, id)?.linked_item_ids ?? []).map(String);
}
function num(item: RawItem, id: string): number | null {
  const t = text(item, id);
  if (!t) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}
function hasFile(item: RawItem, id: string): boolean {
  const v = col(item, id)?.value;
  if (!v) return false;
  try {
    const parsed = JSON.parse(v) as { files?: unknown[] };
    return Array.isArray(parsed.files) && parsed.files.length > 0;
  } catch {
    return false;
  }
}
function checked(item: RawItem, id: string): boolean {
  const v = col(item, id)?.value;
  if (!v) return false;
  try {
    const c = (JSON.parse(v) as { checked?: unknown }).checked;
    return c === true || c === "true";
  } catch {
    return false;
  }
}

export async function itemsByIds(env: ServerEnv, ids: string[], fields: string): Promise<RawItem[]> {
  const out: RawItem[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const data = await mondayQuery<{ items: RawItem[] }>(
      env,
      `query { items(ids: [${chunk.join(",")}], limit: 100) { ${fields} } }`
    );
    out.push(...(data.items ?? []));
  }
  return out;
}

export function israelToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
}

/** "מלון יערים | 2026-12-13" → "מלון יערים" */
function eventNameFromOrder(name: string): string {
  return name.replace(/\s*\|\s*\d{4}-\d{2}-\d{2}\s*$/, "").replace(/\s+/g, " ").trim();
}

/** "05.11.2026, 22.11.2026" → ["2026-11-05", "2026-11-22"] */
function parseEventDates(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => `${m[3]}-${m[2]}-${m[1]}`);
}

function parseOrderIds(item: RawItem): string[] {
  try {
    const parsed = JSON.parse(text(item, INVOICE_COLUMNS.ORDER_IDS_JSON)) as unknown;
    if (Array.isArray(parsed) && parsed.length) return parsed.map(String);
  } catch {
    /* נופלים לעמודת הקישור */
  }
  return linked(item, INVOICE_COLUMNS.ORDER_RELATION);
}

let accountSlugCache: string | null = null;
export async function getAccountSlug(env: ServerEnv): Promise<string> {
  if (accountSlugCache) return accountSlugCache;
  const data = await mondayQuery<{ me: { account: { slug: string } } }>(env, `query { me { account { slug } } }`);
  accountSlugCache = data.me.account.slug;
  return accountSlugCache;
}

export class NotArtistItemError extends Error {}

/** פריט ב-Monday → הלוח שלו; זורק אם הוא לא בלוח האומנים */
export async function assertArtistItem(env: ServerEnv, itemId: string): Promise<void> {
  const data = await mondayQuery<{ items: RawItem[] }>(env, `query { items(ids: [${Number(itemId)}]) { id name board { id } column_values(ids: []) { id } } }`);
  const item = data.items?.[0];
  if (!item || item.board?.id !== String(BOARDS.ARTISTS)) {
    throw new NotArtistItemError("הכרטיס זמין רק לפריטים בלוח האומנים");
  }
}

/** כל הנתונים של אומן אחד, לכל התקופות. קריאה בלבד. */
export async function fetchCardData(env: ServerEnv, artistId: string, now: Date = new Date()): Promise<CardData> {
  const id = Number(artistId);
  if (!Number.isInteger(id) || id <= 0) throw new NotArtistItemError("מזהה אומן לא תקין");

  const artistData = await mondayQuery<{ items: RawItem[] }>(
    env,
    `query { items(ids: [${id}]) { id name board { id } column_values(ids: ["${ARTIST_COLUMNS.TAX_STATUS}", "${ARTIST_COLUMNS.REGISTRATIONS_RELATION}", "${ARTIST_COLUMNS.INVOICES_RELATION}"]) { ${CV_FIELDS} } } }`
  );
  const artist = artistData.items?.[0];
  if (!artist || artist.board?.id !== String(BOARDS.ARTISTS)) {
    throw new NotArtistItemError("הכרטיס זמין רק לפריטים בלוח האומנים");
  }

  const feedbackCol = env.FEEDBACK_SUBITEM_RELATION_COLUMN_ID?.trim() ?? "";
  const leadCol = env.SUBITEM_LEAD_COLUMN_ID?.trim() ?? "";
  const subitemCols = [
    SUBITEM_COLUMNS.ARTIST_RELATION,
    SUBITEM_COLUMNS.ATTENDANCE,
    SUBITEM_COLUMNS.CANDIDACY,
    SUBITEM_COLUMNS.PARTICIPANT_TYPE,
    SUBITEM_COLUMNS.INVOICE_RELATION,
    ...(feedbackCol ? [feedbackCol] : []),
    ...(leadCol ? [leadCol] : []),
  ];
  const invoiceCols = [
    INVOICE_COLUMNS.PAYMENT_STATUS,
    INVOICE_COLUMNS.SUBMISSION_STATUS,
    INVOICE_COLUMNS.ACTIVITY_MONTH,
    INVOICE_COLUMNS.AMOUNT_REPORTED,
    INVOICE_COLUMNS.AMOUNT_EXPECTED,
    INVOICE_COLUMNS.INVOICE_NUMBER,
    INVOICE_COLUMNS.PAYMENT_REQUEST_NUMBER,
    INVOICE_COLUMNS.ARTIST_RELATION,
    INVOICE_COLUMNS.ORDER_RELATION,
    INVOICE_COLUMNS.ORDER_IDS_JSON,
    INVOICE_COLUMNS.ACCOUNTING_FILE,
    INVOICE_COLUMNS.EVENT_DATES,
  ];
  const orderCols = [ORDER_COLUMNS.DATE, ORDER_COLUMNS.STATUS, ORDER_COLUMNS.LOCATION_TEXT, ORDER_COLUMNS.REGION, ORDER_COLUMNS.UNIT_NAME];

  const quote = (ids: string[]) => ids.map((c) => `"${c}"`).join(", ");
  const subitemIds = linked(artist, ARTIST_COLUMNS.REGISTRATIONS_RELATION);
  const invoiceIds = linked(artist, ARTIST_COLUMNS.INVOICES_RELATION);

  const [subitems, invoiceItems, accountSlug] = await Promise.all([
    itemsByIds(env, subitemIds, `id name board { id } parent_item { id } column_values(ids: [${quote(subitemCols)}]) { ${CV_FIELDS} }`),
    itemsByIds(env, invoiceIds, `id name board { id } column_values(ids: [${quote(invoiceCols)}]) { ${CV_FIELDS} }`),
    getAccountSlug(env),
  ]);

  // הקישורים החוזרים מלוח האומנים נבדקו מול סריקה מלאה של הלוחות (03.12.2026, 675 אומנים, 0 הבדלים).
  // בכל זאת מסננים: רק רישומים בלוח הרישומים שמקושרים לאומן הזה, ורק בקשות שמקושרות אליו.
  const ownSubitems = subitems.filter(
    (s) => s.board?.id === String(BOARDS.SUBITEMS) && linked(s, SUBITEM_COLUMNS.ARTIST_RELATION).includes(String(id))
  );
  const ownInvoices = invoiceItems.filter(
    (i) => i.board?.id === String(BOARDS.INVOICES) && linked(i, INVOICE_COLUMNS.ARTIST_RELATION).includes(String(id))
  );

  const orderIds = [...new Set(ownSubitems.map((s) => s.parent_item?.id).filter((x): x is string => Boolean(x)))];
  const orders = await itemsByIds(env, orderIds, `id name column_values(ids: [${quote(orderCols)}]) { ${CV_FIELDS} }`);
  const orderById = new Map(orders.map((o) => [o.id, o]));

  const registrations: CardRegistration[] = ownSubitems.map((s) => {
    const order = s.parent_item ? orderById.get(s.parent_item.id) : undefined;
    const eventName = order ? eventNameFromOrder(order.name) : s.name;
    const unit = order ? text(order, ORDER_COLUMNS.UNIT_NAME) : "";
    const place = order ? text(order, ORDER_COLUMNS.LOCATION_TEXT) : "";
    const region = order ? text(order, ORDER_COLUMNS.REGION) : "";
    return {
      subitemId: s.id,
      orderId: s.parent_item?.id ?? "",
      eventName: unit ? `${eventName} · ${unit}` : eventName,
      location: place && place !== eventName ? place : region || place,
      date: order ? text(order, ORDER_COLUMNS.DATE).slice(0, 10) : "",
      orderStatus: order ? text(order, ORDER_COLUMNS.STATUS) : "",
      candidacy: text(s, SUBITEM_COLUMNS.CANDIDACY),
      attendance: text(s, SUBITEM_COLUMNS.ATTENDANCE),
      participantType: text(s, SUBITEM_COLUMNS.PARTICIPANT_TYPE),
      isLead: leadCol ? checked(s, leadCol) : false,
      invoiceIds: linked(s, SUBITEM_COLUMNS.INVOICE_RELATION),
      feedbackItemIds: feedbackCol ? linked(s, feedbackCol) : [],
    };
  });

  const invoices: CardInvoice[] = ownInvoices.map((i) => ({
    id: i.id,
    name: i.name,
    paymentStatus: text(i, INVOICE_COLUMNS.PAYMENT_STATUS),
    submissionStatus: text(i, INVOICE_COLUMNS.SUBMISSION_STATUS),
    activityDate: text(i, INVOICE_COLUMNS.ACTIVITY_MONTH).slice(0, 10),
    eventDates: parseEventDates(text(i, INVOICE_COLUMNS.EVENT_DATES)),
    amountReported: num(i, INVOICE_COLUMNS.AMOUNT_REPORTED),
    amountExpected: num(i, INVOICE_COLUMNS.AMOUNT_EXPECTED),
    hasAccountingFile: hasFile(i, INVOICE_COLUMNS.ACCOUNTING_FILE),
    orderIds: parseOrderIds(i),
    invoiceNumber: text(i, INVOICE_COLUMNS.INVOICE_NUMBER),
    paymentRequestNumber: text(i, INVOICE_COLUMNS.PAYMENT_REQUEST_NUMBER),
  }));

  const feedbackBoard = env.FEEDBACK_BOARD_ID?.trim() ?? "";
  return {
    artist: { id: artist.id, name: artist.name, taxStatus: text(artist, ARTIST_COLUMNS.TAX_STATUS) },
    registrations,
    invoices,
    feedback: {
      enabled: Boolean(feedbackCol),
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(env.FEEDBACK_START_DATE?.trim() ?? "") ? env.FEEDBACK_START_DATE!.trim() : "",
      boardUrl: feedbackBoard ? `https://${accountSlug}.monday.com/boards/${feedbackBoard}/pulses/` : "",
    },
    today: israelToday(now),
    accountSlug,
  };
}
