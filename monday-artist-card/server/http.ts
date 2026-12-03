import { AuthError, verifySessionToken, type MondaySession } from "./auth";
import { NotArtistItemError, type ServerEnv } from "./monday";
import { UploadError } from "./upload";

export type FunctionEnv = ServerEnv & {
  MONDAY_APP_CLIENT_SECRET?: string;
  MONDAY_ACCOUNT_ID?: string;
  ANTHROPIC_API_KEY?: string;
};

export function getEnv(): FunctionEnv {
  return process.env as FunctionEnv;
}

/** גודל קובץ מרבי — גוף בקשה ל-Netlify Function מוגבל ל-6MB */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function authenticate(req: Request, env: FunctionEnv): Promise<MondaySession> {
  return verifySessionToken(req.headers.get("authorization"), env);
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AuthError) return json({ error: err.message }, 401);
  if (err instanceof NotArtistItemError) return json({ error: err.message }, 403);
  if (err instanceof UploadError) return json({ error: err.message }, err.status);
  console.error(err);
  return json({ error: "שגיאה בשרת. נסו שוב בעוד רגע." }, 500);
}

export async function readFile(form: FormData): Promise<{ bytes: Uint8Array; name: string; type: string }> {
  const file = form.get("file");
  if (!file || typeof file === "string") throw new UploadError("חסר קובץ");
  if (file.size === 0) throw new UploadError("הקובץ ריק");
  if (file.size > MAX_FILE_BYTES) throw new UploadError("הקובץ גדול מ-4MB. אפשר לצלם שוב או לשמור כ-PDF קטן יותר.");
  const type = file.type || "";
  const okType = type === "application/pdf" || type.startsWith("image/") || /\.(pdf|jpe?g|png|webp|gif)$/i.test(file.name);
  if (!okType) throw new UploadError("אפשר להעלות PDF או תמונה בלבד");
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name || "document", type };
}
