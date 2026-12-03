/**
 * לקוח Green API (וואטסאפ) מהשרת. כל קריאה היא POST עם JSON, חוץ מתמונת קבוצה.
 * המופע הוא אותו מופע ש-Make משתמש בו; כתובת ההתראות שלו תפוסה ב"מנגנון ההסרה",
 * ולכן את חברות בקבוצות בודקים בשאילתה (getGroupData) ולא בהתראות.
 */

const ID_INSTANCE = process.env.GREEN_API_ID_INSTANCE?.trim() ?? "";
const API_TOKEN = process.env.GREEN_API_TOKEN?.trim() ?? "";
const API_HOST =
  process.env.GREEN_API_URL?.trim().replace(/\/$/, "") ||
  (ID_INSTANCE ? `https://${ID_INSTANCE.slice(0, 4)}.api.greenapi.com` : "");

export function isGreenApiConfigured(): boolean {
  return Boolean(ID_INSTANCE && API_TOKEN);
}

async function call<T>(method: string, body: unknown): Promise<T> {
  if (!isGreenApiConfigured()) throw new Error("Green API לא מוגדר (GREEN_API_ID_INSTANCE / GREEN_API_TOKEN)");
  const res = await fetch(`${API_HOST}/waInstance${ID_INSTANCE}/${method}/${API_TOKEN}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Green API ${method} HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Green API ${method}: תשובה לא תקינה`);
  }
}

/** 05X-XXXXXXX / +972... / 972... → 972XXXXXXXXX. מחזיר "" אם אין מספר סביר. */
export function normalizeIsraeliPhone(input: string | null | undefined): string {
  let d = (input ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "972" + d.slice(1);
  if (!d.startsWith("972") && d.length === 9) d = "972" + d;
  return d.length >= 11 && d.length <= 13 ? d : "";
}

export function chatIdForPhone(phone: string): string {
  return `${phone}@c.us`;
}

export interface GroupData {
  groupId: string;
  subject?: string;
  groupInviteLink?: string;
  participants: { id: string; phoneNumber?: string; isAdmin?: boolean; isSuperAdmin?: boolean }[];
}

export async function getGroupData(groupId: string): Promise<GroupData> {
  const data = await call<GroupData>("getGroupData", { groupId });
  return { ...data, participants: data.participants ?? [] };
}

/** מספרי הטלפון (972...) של כל המשתתפים בקבוצה. */
export function groupPhones(group: GroupData): Set<string> {
  const phones = new Set<string>();
  for (const p of group.participants) {
    const raw = p.phoneNumber || p.id;
    if (raw && raw.endsWith("@c.us")) phones.add(raw.split("@")[0]);
  }
  return phones;
}

export async function addGroupParticipant(groupId: string, phone: string): Promise<boolean> {
  const r = await call<{ addParticipant?: boolean }>("addGroupParticipant", {
    groupId,
    participantChatId: chatIdForPhone(phone),
  });
  return r.addParticipant === true;
}

export async function removeGroupParticipant(groupId: string, phone: string): Promise<boolean> {
  const r = await call<{ removeParticipant?: boolean }>("removeGroupParticipant", {
    groupId,
    participantChatId: chatIdForPhone(phone),
  });
  return r.removeParticipant === true;
}

export async function sendMessage(phone: string, message: string): Promise<string | null> {
  const r = await call<{ idMessage?: string }>("sendMessage", { chatId: chatIdForPhone(phone), message });
  return r.idMessage ?? null;
}

export async function checkWhatsapp(phone: string): Promise<boolean> {
  const r = await call<{ existsWhatsapp?: boolean }>("checkWhatsapp", { phoneNumber: Number(phone) });
  return r.existsWhatsapp === true;
}

export async function createGroup(
  groupName: string,
  phones: string[]
): Promise<{ chatId: string; groupInviteLink: string }> {
  const r = await call<{ created?: boolean; chatId?: string; groupInviteLink?: string }>("createGroup", {
    groupName,
    chatIds: phones.map(chatIdForPhone),
  });
  if (!r.created || !r.chatId) throw new Error("יצירת הקבוצה נכשלה");
  return { chatId: r.chatId, groupInviteLink: r.groupInviteLink ?? "" };
}

export async function setGroupAdmin(groupId: string, phone: string): Promise<void> {
  await call("setGroupAdmin", { groupId, participantChatId: chatIdForPhone(phone) });
}

/** תמונת קבוצה: מוריד את הקובץ מהכתובת ושולח כ-multipart. */
export async function setGroupPictureFromUrl(groupId: string, url: string): Promise<void> {
  if (!isGreenApiConfigured()) throw new Error("Green API לא מוגדר");
  const img = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!img.ok) throw new Error(`הורדת תמונת הקבוצה נכשלה: ${img.status}`);
  const form = new FormData();
  form.append("groupId", groupId);
  form.append("file", new Blob([await img.arrayBuffer()], { type: "image/jpeg" }), "group.jpg");
  const res = await fetch(`${API_HOST}/waInstance${ID_INSTANCE}/setGroupPicture/${API_TOKEN}`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Green API setGroupPicture HTTP ${res.status}`);
}
