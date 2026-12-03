/**
 * בדיקת המסמך החשבונאי — עותק של הלוגיקה באפליקציה הראשית:
 * src/lib/invoiceExtract.ts (חילוץ AI + סיווג לפי כותרת),
 * src/lib/invoiceValidation.ts (השוואת מספר/סכום),
 * src/lib/invoiceDocuments.ts (checkDocumentTypeForAccounting, תווית לפי סוג עוסק).
 * כשמשנים שם — לעדכן גם כאן.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createHmac, createHash, timingSafeEqual } from "node:crypto";

export type DocumentClassification = "receipt" | "payment_request" | "other";

export interface ExtractedFields {
  receiptNumber: string | null;
  amount: number | null;
  description: string | null;
  documentType: DocumentClassification | null;
}

/** אותו מודל כמו באפליקציה הראשית */
const EXTRACT_MODEL = "claude-haiku-4-5-20251001";

const PROMPT = `You are analyzing an Israeli financial document. It may be a photo that is rotated or sideways, and may be a handwritten page from a pre-printed receipt book (often bilingual Hebrew/English, e.g. "קבלה מס' / RECEIPT No."). Read it in its correct orientation.
Extract the following fields:
1. receiptNumber: the invoice/receipt number or ID
2. amount: the total amount (as a number, no currency symbol)
3. description: a short 1-sentence description of what the document is for (in Hebrew if the document is in Hebrew)
4. documentTitle: the EXACT main title/header text that names the document TYPE — copy it verbatim from the most prominent heading. In Israeli documents this is one of: "קבלה", "חשבונית מס קבלה", "חשבונית מס", "חשבונית", "חשבון עסקה", "דרישת תשלום", "הצעת מחיר". Copy ONLY the type heading, not the business name. null if there is no such heading.
5. isFinancialDocument: true if this is an invoice/receipt/payment-demand type document; false for anything else (a random photo, a blank page, a bank statement, an ID, etc.).

Return ONLY a valid JSON object:
{
  "receiptNumber": "<string or null>",
  "amount": <number or null>,
  "description": "<string or null>",
  "documentTitle": "<string or null>",
  "isFinancialDocument": <true or false>
}`;

export function classifyDocument(documentTitle: unknown, isFinancialDocument: unknown): DocumentClassification | null {
  const title = typeof documentTitle === "string" ? documentTitle.trim() : "";
  if (title.includes("קבלה") || /receipt/i.test(title)) return "receipt";
  if (/חשבון\s*עסקה|חשבונית|דרישת\s*תשלום|הצעת\s*מחיר|פרופורמה|proforma|invoice/i.test(title)) {
    return "payment_request";
  }
  if (isFinancialDocument === false) return "other";
  if (isFinancialDocument === true) return "payment_request";
  return null;
}

export function resolveMediaType(name: string, type: string): string {
  if (type) return type;
  const n = name.toLowerCase();
  if (n.endsWith(".pdf")) return "application/pdf";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".gif")) return "image/gif";
  if (n.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export async function extractDocument(
  bytes: Uint8Array,
  name: string,
  type: string,
  apiKey: string | undefined,
  timeoutMs = 7000
): Promise<ExtractedFields | null> {
  const key = apiKey?.trim();
  if (!key) return null;
  const client = new Anthropic({ apiKey: key, maxRetries: 1 });
  const mediaType = resolveMediaType(name, type);
  const data = Buffer.from(bytes).toString("base64");
  const content = mediaType.startsWith("image/")
    ? ({
        type: "image",
        source: { type: "base64", media_type: mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp", data },
      } as const)
    : ({ type: "document", source: { type: "base64", media_type: "application/pdf", data } } as const);

  const run = async (): Promise<ExtractedFields | null> => {
    const message = await client.messages.create({
      model: EXTRACT_MODEL,
      max_tokens: 512,
      messages: [{ role: "user", content: [content, { type: "text", text: PROMPT }] }],
    });
    const block = message.content.find((b) => b.type === "text");
    const match = (block && block.type === "text" ? block.text : "").match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    return {
      receiptNumber: parsed.receiptNumber != null ? String(parsed.receiptNumber) : null,
      amount: parsed.amount != null && Number.isFinite(Number(parsed.amount)) ? Number(parsed.amount) : null,
      description: parsed.description != null ? String(parsed.description) : null,
      documentType: classifyDocument(parsed.documentTitle, parsed.isFinancialDocument),
    };
  };

  try {
    return await Promise.race([run(), new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
  } catch (err) {
    console.error("document extraction failed:", err);
    return null;
  }
}

export function amountsMatch(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.009;
}

function normalizeDocNumber(value: string): string {
  return value.replace(/\s+/g, "").replace(/[^\dA-Za-zא-ת\-/]/g, "").toLowerCase();
}

export function numbersMatch(a: string, b: string): boolean {
  const na = normalizeDocNumber(a);
  const nb = normalizeDocNumber(b);
  if (!na || !nb) return true;
  return na === nb || na.endsWith(nb) || nb.endsWith(na);
}

/** עוסק פטור — קבלה, עוסק מורשה — חשבונית מס קבלה */
export function accountingDocumentLabel(taxStatus: string): string | null {
  if (taxStatus === "פטור") return "קבלה";
  if (taxStatus === "מורשה") return "חשבונית מס קבלה";
  return null;
}

const NOT_A_DOCUMENT_ERROR = "המסמך שהועלה אינו נראה כבקשת תשלום או קבלה. יש להעלות מסמך תקין.";

export function checkDocumentTypeForAccounting(
  docType: DocumentClassification | null | undefined,
  accountingLabel: string
): { ok: boolean; error?: string; needsReview?: boolean } {
  if (docType == null) return { ok: true, needsReview: true };
  if (docType === "payment_request") return { ok: false, error: `זו בקשת תשלום — יש להעלות ${accountingLabel}` };
  if (docType === "other") return { ok: false, error: NOT_A_DOCUMENT_ERROR };
  return { ok: true };
}

// ── תוצאת חילוץ חתומה: שלב ההעלאה לא מריץ AI שוב (מגבלת זמן של Netlify Functions) ──

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hmac(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signExtraction(extracted: ExtractedFields | null, fileHash: string, secret: string): string {
  const body = Buffer.from(JSON.stringify({ e: extracted, h: fileHash, t: Date.now() })).toString("base64url");
  return `${body}.${hmac(secret, body)}`;
}

/** מחזיר את תוצאת החילוץ אם החתימה תקפה, שייכת לאותו קובץ ונוצרה בשעה האחרונה; אחרת undefined */
export function verifyExtraction(token: string, fileHash: string, secret: string): ExtractedFields | null | undefined {
  const [body, sig] = token.split(".");
  if (!body || !sig) return undefined;
  const expected = Buffer.from(hmac(secret, body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { e: ExtractedFields | null; h: string; t: number };
    if (parsed.h !== fileHash || Date.now() - parsed.t > 60 * 60 * 1000) return undefined;
    return parsed.e;
  } catch {
    return undefined;
  }
}
