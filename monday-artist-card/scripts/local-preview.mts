/**
 * תצוגה מקומית של הכרטיס מחוץ ל-Monday, עם נתונים אמיתיים (קריאה בלבד):
 *
 *   npm run build
 *   MONDAY_API_TOKEN=... npm run preview:local
 *   → פותחים את הכתובת שמודפסת (http://localhost:8899/?devItemId=...&devToken=...)
 *
 * מגיש את dist ואת הפונקציה artist-card עם Client Secret מקומי זמני (לא הסוד האמיתי).
 * נקודות ההעלאה כבויות כאן בכוונה, כדי שלא ייכתב כלום ל-Monday מסביבת פיתוח.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { SignJWT } from "jose";

const LOCAL_SECRET = "local-preview-only";
process.env.MONDAY_APP_CLIENT_SECRET = LOCAL_SECRET;
const { default: artistCard } = await import("../netlify/functions/artist-card");

const itemId = process.argv[2] ?? "2778754032";
const token = await new SignJWT({ dat: { user_id: 0, account_id: 0 } })
  .setProtectedHeader({ alg: "HS256" })
  .setExpirationTime("8h")
  .sign(new TextEncoder().encode(LOCAL_SECRET));

const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const dist = join(process.cwd(), "dist");

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost:8899");
  if (url.pathname === "/api/artist-card") {
    const r = await artistCard(new Request(url, { headers: { authorization: String(req.headers.authorization ?? "") } }));
    res.writeHead(r.status, { "content-type": "application/json; charset=utf-8" });
    res.end(await r.text());
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "העלאה כבויה בתצוגה המקומית" }));
    return;
  }
  const file = join(dist, url.pathname === "/" ? "index.html" : url.pathname);
  if (!file.startsWith(dist) || !existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(8899, () => {
  console.log(`http://localhost:8899/?devItemId=${itemId}&devToken=${token}`);
});
