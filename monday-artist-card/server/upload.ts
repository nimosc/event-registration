/**
 * העלאת מסמך חשבונאי (קבלה / חשבונית מס קבלה) בשם האומן על בקשת תשלום פתוחה.
 * מקביל ל-src/app/api/invoices/accounting-document/route.ts באפליקציה הראשית:
 * אותן בדיקות (בעלות, סוג עוסק, שלב ההגשה, חודש אחד, מספר מסמך, סוג המסמך לפי AI),
 * אותן עמודות ואותם סטטוסים. ההבדלים:
 * - הקובץ מצורף לפני כתיבת הסטטוסים; כשל צירוף = שגיאה ושום דבר לא משתנה
 *   (אין כאן Vercel Blob לניסיון חוזר מאוחר).
 * - נרשם עדכון (update) על בקשת התשלום: מי העלה, מכרטיס האומן.
 */
import {
  ARTIST_COLUMNS,
  BOARDS,
  INVOICE_COLUMNS,
  INVOICE_FILE_STATUS_ATTACHED,
  INVOICE_MATCH_STATUS,
  INVOICE_SUBMISSION_STATUS,
  ORDER_COLUMNS,
  SUBITEM_COLUMNS,
  SUBITEM_INVOICE_STATUS_SUBMITTED,
} from "../shared/config";
import {
  accountingDocumentLabel,
  amountsMatch,
  checkDocumentTypeForAccounting,
  numbersMatch,
  type ExtractedFields,
} from "./documentCheck";
import { israelToday, itemsByIds, mondayQuery, type ServerEnv } from "./monday";
import type { MondaySession } from "./auth";

export class UploadError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

interface CV {
  id: string;
  text: string | null;
  value: string | null;
  linked_item_ids?: string[];
}
interface Item {
  id: string;
  name: string;
  board?: { id: string };
  parent_item?: { id: string } | null;
  column_values: CV[];
}
const CV_FIELDS = `id text value ... on BoardRelationValue { linked_item_ids }`;
const t = (i: Item, id: string) => i.column_values.find((c) => c.id === id)?.text?.trim() ?? "";
const links = (i: Item, id: string) => (i.column_values.find((c) => c.id === id)?.linked_item_ids ?? []).map(String);
const num = (i: Item, id: string) => {
  const n = Number(t(i, id).replace(/,/g, ""));
  return t(i, id) && Number.isFinite(n) ? n : 0;
};
function hasFile(i: Item, id: string): boolean {
  const v = i.column_values.find((c) => c.id === id)?.value;
  if (!v) return false;
  try {
    const f = (JSON.parse(v) as { files?: unknown[] }).files;
    return Array.isArray(f) && f.length > 0;
  } catch {
    return false;
  }
}

export interface UploadInput {
  artistId: string;
  invoiceId: string;
  invoiceNumber: string;
  file: { bytes: Uint8Array; name: string; type: string };
  /** תוצאת החילוץ (מאומתת בחתימה); null = החילוץ לא היה זמין */
  extracted: ExtractedFields | null;
  session: MondaySession;
}

export interface UploadResult {
  invoiceId: string;
  documentLabel: string;
  flagged: string | null;
}

async function attachFile(env: ServerEnv, itemId: string, file: UploadInput["file"]): Promise<void> {
  const mutation = `mutation ($file: File!) { add_file_to_column(item_id: ${Number(itemId)}, column_id: "${INVOICE_COLUMNS.ACCOUNTING_FILE}", file: $file) { id } }`;
  const tokenValue = env.MONDAY_API_TOKEN!.trim();
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const form = new FormData();
      form.append("query", mutation);
      form.append("variables[file]", new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type || "application/octet-stream" }), file.name);
      const res = await fetch("https://api.monday.com/v2/file", {
        method: "POST",
        headers: { Authorization: tokenValue.startsWith("Bearer ") ? tokenValue : `Bearer ${tokenValue}` },
        body: form,
      });
      if (!res.ok) throw new Error(`Monday file upload ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as { errors?: { message: string }[] };
      if (json.errors?.length) throw new Error(`Monday file upload: ${json.errors[0].message}`);
      return;
    } catch (err) {
      lastError = err;
      console.error(`[invoice ${itemId}] attach attempt ${attempt + 1} failed:`, err);
      if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastError;
}

function monthKeyOf(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  return m ? `${m[1]}-${m[2]}` : "";
}

export async function uploadAccountingDocument(env: ServerEnv, input: UploadInput): Promise<UploadResult> {
  const { artistId, invoiceId, session } = input;
  if (session.isViewOnly || session.isGuest) {
    throw new UploadError("למשתמש צפייה או אורח אין הרשאה להעלות מסמכים", 403);
  }
  if (!/^\d+$/.test(artistId) || !/^\d+$/.test(invoiceId)) throw new UploadError("מזהה לא תקין");
  const invoiceNumber = input.invoiceNumber.trim();
  if (!invoiceNumber) throw new UploadError("חובה למלא מספר חשבונית / קבלה");

  const invoiceCols = [
    INVOICE_COLUMNS.ARTIST_RELATION,
    INVOICE_COLUMNS.SUBMISSION_STATUS,
    INVOICE_COLUMNS.ACCOUNTING_FILE,
    INVOICE_COLUMNS.AMOUNT_REPORTED,
    INVOICE_COLUMNS.AMOUNT_EXPECTED,
    INVOICE_COLUMNS.ACTIVITY_MONTH,
    INVOICE_COLUMNS.ORDER_IDS_JSON,
    INVOICE_COLUMNS.ORDER_RELATION,
  ]
    .map((c) => `"${c}"`)
    .join(", ");
  const data = await mondayQuery<{ items: Item[] }>(
    env,
    `query {
      items(ids: [${Number(artistId)}, ${Number(invoiceId)}]) {
        id name board { id }
        column_values(ids: ["${ARTIST_COLUMNS.TAX_STATUS}", "${ARTIST_COLUMNS.REGISTRATIONS_RELATION}", ${invoiceCols}]) { ${CV_FIELDS} }
      }
    }`
  );
  const artist = data.items.find((i) => i.id === artistId);
  const invoice = data.items.find((i) => i.id === invoiceId);
  if (!artist || artist.board?.id !== String(BOARDS.ARTISTS)) throw new UploadError("האומן לא נמצא בלוח האומנים", 404);
  if (!invoice || invoice.board?.id !== String(BOARDS.INVOICES)) throw new UploadError("בקשת התשלום לא נמצאה", 404);
  if (!links(invoice, INVOICE_COLUMNS.ARTIST_RELATION).includes(artistId)) {
    throw new UploadError("בקשת התשלום לא שייכת לאומן הזה", 403);
  }

  const label = accountingDocumentLabel(t(artist, ARTIST_COLUMNS.TAX_STATUS));
  if (!label) throw new UploadError("לאומן לא מוגדר סוג עוסק (מורשה / פטור) בלוח האומנים");

  const submission = t(invoice, INVOICE_COLUMNS.SUBMISSION_STATUS);
  if (hasFile(invoice, INVOICE_COLUMNS.ACCOUNTING_FILE) || submission === INVOICE_SUBMISSION_STATUS.ACCOUNTING) {
    throw new UploadError("לבקשה הזו כבר הוגש מסמך חשבונאי", 409);
  }
  if (submission !== INVOICE_SUBMISSION_STATUS.PAYMENT_REQUEST) {
    throw new UploadError(`אפשר להעלות ${label} רק על בקשת תשלום שהוגשה`);
  }

  // חודש אחד בלבד (כמו אצל האומן): חודש הפעילות של הבקשה + חודשי ההזמנות שבה
  let orderIds: string[] = [];
  try {
    const parsed = JSON.parse(t(invoice, INVOICE_COLUMNS.ORDER_IDS_JSON)) as unknown;
    if (Array.isArray(parsed)) orderIds = parsed.map(String);
  } catch {
    /* fallback below */
  }
  if (!orderIds.length) orderIds = links(invoice, INVOICE_COLUMNS.ORDER_RELATION);
  const monthKeys = new Set<string>();
  const activity = monthKeyOf(t(invoice, INVOICE_COLUMNS.ACTIVITY_MONTH));
  if (activity) monthKeys.add(activity);
  if (orderIds.length) {
    const orders = await mondayQuery<{ items: Item[] }>(
      env,
      `query { items(ids: [${orderIds.map(Number).join(",")}]) { id name column_values(ids: ["${ORDER_COLUMNS.DATE}"]) { ${CV_FIELDS} } } }`
    );
    for (const o of orders.items) {
      const k = monthKeyOf(t(o, ORDER_COLUMNS.DATE));
      if (k) monthKeys.add(k);
    }
  }
  if (monthKeys.size === 0) throw new UploadError("לבקשה אין חודש פעילות");
  if (monthKeys.size > 1) throw new UploadError(`${label} ניתנת להגשה לחודש אחד בלבד — הבקשה מכסה כמה חודשים`);
  const currentMonth = israelToday().slice(0, 7);
  if ([...monthKeys][0] >= currentMonth) throw new UploadError("ניתן להגיש מסמך לחודש רק לאחר סיום החודש");

  // בדיקות מול החילוץ (אם היה)
  const extracted = input.extracted;
  if (extracted?.receiptNumber?.trim() && !numbersMatch(invoiceNumber, extracted.receiptNumber)) {
    throw new UploadError(`מספר המסמך בקובץ (${extracted.receiptNumber}) אינו תואם למספר שהוזן (${invoiceNumber})`);
  }
  const typeCheck = checkDocumentTypeForAccounting(extracted?.documentType, label);
  if (!typeCheck.ok) throw new UploadError(typeCheck.error ?? "סוג המסמך לא מתאים");
  const expectedAmount = num(invoice, INVOICE_COLUMNS.AMOUNT_REPORTED) || num(invoice, INVOICE_COLUMNS.AMOUNT_EXPECTED);
  const amountMismatch = extracted?.amount != null && !amountsMatch(extracted.amount, expectedAmount);
  const flagged = typeCheck.needsReview
    ? INVOICE_MATCH_STATUS.NEEDS_REVIEW
    : amountMismatch
      ? INVOICE_MATCH_STATUS.RECEIPT_DIFFERENT
      : null;

  // 1. הקובץ. נכשל → שום דבר לא נכתב.
  try {
    await attachFile(env, invoiceId, input.file);
  } catch {
    throw new UploadError("צירוף הקובץ ל-Monday נכשל. לא נשמר דבר — נסו שוב.", 502);
  }

  // 2. פרטי המסמך וסטטוסים (כמו בזרימה של האומן)
  const values: Record<string, unknown> = {
    [INVOICE_COLUMNS.INVOICE_NUMBER]: invoiceNumber,
    [INVOICE_COLUMNS.SUBMISSION_STATUS]: { label: INVOICE_SUBMISSION_STATUS.ACCOUNTING },
    [INVOICE_COLUMNS.FILE_STATUS]: { label: INVOICE_FILE_STATUS_ATTACHED },
    [INVOICE_COLUMNS.PENDING_BLOB]: "",
  };
  if (extracted?.amount != null) values[INVOICE_COLUMNS.AMOUNT_EXTRACTED] = extracted.amount;
  if (flagged) values[INVOICE_COLUMNS.MATCH_STATUS] = { label: flagged };
  await mondayQuery(
    env,
    `mutation ($boardId: ID!, $itemId: ID!, $values: JSON!) {
      change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $values, create_labels_if_missing: true) { id }
    }`,
    { boardId: String(BOARDS.INVOICES), itemId: invoiceId, values: JSON.stringify(values) }
  );

  // 3. תיעוד: מי העלה
  const uploader = await mondayQuery<{ users: { name: string }[] }>(env, `query { users(ids: [${Number(session.userId)}]) { name } }`)
    .then((d) => d.users?.[0]?.name ?? "")
    .catch(() => "");
  const when = new Date().toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
  const note = [
    `📎 ${label} הועלתה בשם האומן מכרטיס האומן ב-Monday.`,
    `הועלה על ידי: ${uploader || "משתמש Monday"} (Monday user id ${session.userId}), ${when}.`,
    `מספר מסמך: ${invoiceNumber}.`,
    flagged ? `סומן "${flagged}" לבדיקה.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  await mondayQuery(env, `mutation ($itemId: ID!, $body: String!) { create_update(item_id: $itemId, body: $body) { id } }`, {
    itemId: invoiceId,
    body: note,
  }).catch((err) => console.error(`[invoice ${invoiceId}] update note failed:`, err));

  // 4. הרישומים של האומן באירועים שבבקשה: קישור לבקשה + "הוגשה" (כמו בזרימה של האומן)
  try {
    const subitemIds = links(artist, ARTIST_COLUMNS.REGISTRATIONS_RELATION);
    if (orderIds.length && subitemIds.length) {
      const subs = (await itemsByIds(
        env,
        subitemIds,
        `id name parent_item { id } column_values(ids: ["${SUBITEM_COLUMNS.ARTIST_RELATION}"]) { ${CV_FIELDS} }`
      )) as Item[];
      const targets = subs.filter(
        (s) => s.parent_item && orderIds.includes(s.parent_item.id) && links(s, SUBITEM_COLUMNS.ARTIST_RELATION).includes(artistId)
      );
      await Promise.all(
        targets.map((s) =>
          mondayQuery(
            env,
            `mutation ($boardId: ID!, $itemId: ID!, $values: JSON!) {
              change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $values) { id }
            }`,
            {
              boardId: String(BOARDS.SUBITEMS),
              itemId: s.id,
              values: JSON.stringify({
                [SUBITEM_COLUMNS.INVOICE_RELATION]: { item_ids: [Number(invoiceId)] },
                [SUBITEM_COLUMNS.INVOICE_STATUS]: { label: SUBITEM_INVOICE_STATUS_SUBMITTED },
              }),
            }
          )
        )
      );
    }
  } catch (err) {
    console.error(`[invoice ${invoiceId}] subitem sync failed:`, err);
  }

  return { invoiceId, documentLabel: label, flagged };
}
