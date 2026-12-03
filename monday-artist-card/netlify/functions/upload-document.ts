/**
 * POST /api/upload-document (multipart: file, artistId, invoiceId, invoiceNumber, extractionToken)
 * שלב 2: מעלה את המסמך החשבונאי על בקשת התשלום בשם האומן. הפעולה היחידה שכותבת ל-Monday.
 */
import type { Config } from "@netlify/functions";
import { extractDocument, sha256Hex, verifyExtraction } from "../../server/documentCheck";
import { UploadError, uploadAccountingDocument } from "../../server/upload";
import { authenticate, errorResponse, getEnv, json, readFile } from "../../server/http";

export default async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const env = getEnv();
    const session = await authenticate(req, env);
    const form = await req.formData();
    const file = await readFile(form);
    const field = (name: string) => String(form.get(name) ?? "").trim();

    // בלי תוצאה חתומה משלב 1 — מריצים את הבדיקה כאן, כדי שאי אפשר לדלג עליה
    const token = field("extractionToken");
    const extracted = token
      ? verifyExtraction(token, sha256Hex(file.bytes), env.MONDAY_APP_CLIENT_SECRET!)
      : await extractDocument(file.bytes, file.name, file.type, env.ANTHROPIC_API_KEY, 5000);
    if (extracted === undefined) throw new UploadError("בדיקת המסמך פגה או לא שייכת לקובץ הזה. בחרו את הקובץ מחדש.");

    const result = await uploadAccountingDocument(env, {
      artistId: field("artistId"),
      invoiceId: field("invoiceId"),
      invoiceNumber: field("invoiceNumber"),
      file,
      extracted,
      session,
    });
    return json({ success: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = { path: "/api/upload-document" };
