/**
 * POST /api/extract-document (multipart: file)
 * שלב 1 של העלאה: חילוץ AI של מספר המסמך, הסכום והסוג — לא כותב כלום ל-Monday.
 * מחזיר את התוצאה + חתימה, ששלב ההעלאה מאמת (כדי לא להריץ AI פעמיים ולהישאר
 * בתוך מגבלת הזמן של Netlify Functions).
 */
import type { Config } from "@netlify/functions";
import { extractDocument, sha256Hex, signExtraction } from "../../server/documentCheck";
import { authenticate, errorResponse, getEnv, json, readFile } from "../../server/http";

export default async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const env = getEnv();
    await authenticate(req, env);
    const file = await readFile(await req.formData());
    const extracted = await extractDocument(file.bytes, file.name, file.type, env.ANTHROPIC_API_KEY);
    const token = signExtraction(extracted, sha256Hex(file.bytes), env.MONDAY_APP_CLIENT_SECRET!);
    return json({ extracted, token });
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = { path: "/api/extract-document" };
