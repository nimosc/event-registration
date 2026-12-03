/**
 * חיבור ל-Monday מתוך ה-iframe: הקשר (איזה פריט פתוח) ו-sessionToken לשרת.
 * לפיתוח מקומי מחוץ ל-Monday: ?devItemId=<id>&devToken=<JWT חתום ב-Client Secret>.
 */
import mondaySdk from "monday-sdk-js";

const monday = mondaySdk();

export interface ItemContext {
  itemId: string;
  boardId: string;
  theme: string;
  userId: string;
}

const params = new URLSearchParams(window.location.search);
const devItemId = params.get("devItemId");
const devToken = params.get("devToken");
export const isDevMode = Boolean(devItemId && devToken);

interface RawContext {
  itemId?: number | string;
  boardId?: number | string;
  theme?: string;
  user?: { id?: number | string };
}

function toContext(raw: RawContext | undefined): ItemContext {
  return {
    itemId: raw?.itemId != null ? String(raw.itemId) : "",
    boardId: raw?.boardId != null ? String(raw.boardId) : "",
    theme: raw?.theme ?? "light",
    userId: raw?.user?.id != null ? String(raw.user.id) : "",
  };
}

export async function getItemContext(): Promise<ItemContext> {
  if (isDevMode) return { itemId: devItemId!, boardId: "", theme: params.get("theme") ?? "light", userId: "" };
  const res = (await monday.get("context")) as { data?: RawContext };
  return toContext(res.data);
}

export function onContextChange(cb: (ctx: ItemContext) => void): () => void {
  if (isDevMode) return () => {};
  const unsubscribe = monday.listen("context", (res: { data?: unknown }) => cb(toContext(res.data as RawContext)));
  return typeof unsubscribe === "function" ? unsubscribe : () => {};
}

/** טוקן טרי לכל קריאה — ה-sessionToken של Monday קצר-מועד */
export async function getSessionToken(): Promise<string> {
  if (isDevMode) return devToken!;
  const res = (await monday.get("sessionToken")) as { data?: string };
  if (!res.data) throw new Error("לא התקבל טוקן מ-Monday");
  return res.data;
}

/** פותח פריט אחר (שורת משוב) בתוך Monday; מחוץ ל-Monday — בלשונית חדשה */
export function openItem(itemId: string, fallbackUrl: string): void {
  if (isDevMode) {
    window.open(fallbackUrl, "_blank", "noopener");
    return;
  }
  monday.execute("openItemCard", { itemId: Number(itemId), kind: "columns" }).catch(() => {
    window.open(fallbackUrl, "_blank", "noopener");
  });
}

export const insideMonday = window.parent !== window;
