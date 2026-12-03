/**
 * GET /api/artist-card?itemId=<artist item id>
 * מחזיר את הנתונים הגולמיים של האומן (כל התקופות). המדדים מחושבים בדפדפן
 * (shared/metrics.ts), כך שהחלפת שנה/חודש לא פונה שוב לשרת. קריאה בלבד.
 */
import type { Config } from "@netlify/functions";
import { fetchCardData } from "../../server/monday";
import { authenticate, errorResponse, getEnv, json } from "../../server/http";

export default async (req: Request): Promise<Response> => {
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
  try {
    const env = getEnv();
    await authenticate(req, env);
    const itemId = new URL(req.url).searchParams.get("itemId") ?? "";
    if (!/^\d+$/.test(itemId)) return json({ error: "חסר מזהה פריט" }, 400);
    // fetchCardData מוודא שהפריט בלוח האומנים, אחרת NotArtistItemError (403)
    const data = await fetchCardData(env, itemId);
    return json(data);
  } catch (err) {
    return errorResponse(err);
  }
};

export const config: Config = { path: "/api/artist-card" };
