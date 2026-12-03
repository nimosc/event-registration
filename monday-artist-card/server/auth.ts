/**
 * אימות ה-sessionToken שהאפליקציה מקבלת מ-Monday (monday.get("sessionToken")).
 * זה JWT שנחתם ב-Client Secret של האפליקציה (HS256). בלי חתימה תקפה — אין גישה.
 */
import { jwtVerify } from "jose";

export interface MondaySession {
  userId: string;
  accountId: string;
  isAdmin: boolean;
  isViewOnly: boolean;
  isGuest: boolean;
}

export class AuthError extends Error {}

interface SessionPayload {
  dat?: {
    user_id?: number | string;
    account_id?: number | string;
    is_admin?: boolean;
    is_view_only?: boolean;
    is_guest?: boolean;
  };
}

export async function verifySessionToken(
  authorization: string | null | undefined,
  env: { MONDAY_APP_CLIENT_SECRET?: string; MONDAY_ACCOUNT_ID?: string }
): Promise<MondaySession> {
  const secret = env.MONDAY_APP_CLIENT_SECRET?.trim();
  if (!secret) throw new AuthError("MONDAY_APP_CLIENT_SECRET is not set");

  const raw = (authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!raw) throw new AuthError("חסר טוקן של Monday");

  let payload: SessionPayload;
  try {
    ({ payload } = await jwtVerify<SessionPayload>(raw, new TextEncoder().encode(secret), { algorithms: ["HS256"] }));
  } catch {
    throw new AuthError("טוקן Monday לא תקין או שפג תוקפו");
  }

  const dat = payload.dat ?? {};
  const session: MondaySession = {
    userId: String(dat.user_id ?? ""),
    accountId: String(dat.account_id ?? ""),
    isAdmin: dat.is_admin === true,
    isViewOnly: dat.is_view_only === true,
    isGuest: dat.is_guest === true,
  };
  if (!session.userId || !session.accountId) throw new AuthError("טוקן Monday חסר פרטי משתמש");

  // האפליקציה פרטית לחשבון של נשימה; אם מוגדר — לא מקבלים טוקן מחשבון אחר.
  const expectedAccount = env.MONDAY_ACCOUNT_ID?.trim();
  if (expectedAccount && session.accountId !== expectedAccount) {
    throw new AuthError("חשבון Monday לא מורשה");
  }
  return session;
}
