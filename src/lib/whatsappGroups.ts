/**
 * קבוצות הוואטסאפ של האירועים: האפליקציה מדברת ישירות עם Green API.
 *
 * - אישור מועמדות / שיבוץ ידני → הוספה לקבוצה (ויצירתה אם אין), ותמיד הודעה פרטית עם הקישור:
 *   נוסף → "צירפנו אותך, ודא/י שאת/ה בקבוצה"; נחסם → "הצטרפ/י דרך הקישור".
 * - דחיית מועמדות → הודעת דחייה והוצאה מהקבוצה. ביטול רישום על ידי מנהל → הוצאה מהקבוצה.
 * - בדיקה כל שעה בשעות היום: מי באמת בקבוצה, ספירה בהזמנה, ואישור הגעה אוטומטי:
 *   בקבוצה בבדיקה של ערב האירוע (21:00) → "הגיע", אחרת "לא הגיע". יציאה אחרי האירוע לא משנה.
 *
 * הכל מאחורי מתג (כבוי / בדיקה / פעיל) שנשמר בסופאבייס. כבוי → האפליקציה לא נוגעת בוואטסאפ ו-Make ממשיך כרגיל.
 * מאנדיי הוא מקור האמת לסטטוסים; סופאבייס שומר לוג ומצב עזר (group_presence).
 */

import {
  BOARDS,
  MONDAY_COLUMN_VALUE_FIELDS,
  getColumnValue,
  getLinkedItemIdsAsNumbers,
  mapMondayAttendanceToInternal,
  isMondayCandidacyApproved,
  mondayQuery,
  parseMondayDateValue,
  type MondayItem,
} from "@/lib/monday";
import {
  addGroupParticipant,
  checkWhatsapp,
  createGroup,
  getGroupData,
  groupPhones,
  isGreenApiConfigured,
  normalizeIsraeliPhone,
  removeGroupParticipant,
  sendMessage,
  setGroupAdmin,
  setGroupPictureFromUrl,
} from "@/lib/greenApi";
import {
  getAppSetting,
  getGroupPresence,
  logAutomation,
  setAppSetting,
  upsertGroupPresence,
  type GroupPresenceRow,
} from "@/lib/supabaseAdmin";

const SOURCE = "whatsapp-groups";

// ─── עמודות ────────────────────────────────────────────────────────────────
const ORDER_DATE_COL = "date_mm18mqn2";
const ORDER_STATUS_COL = "color_mm18ej76";
const ORDER_LOCATION_COL = "text_mm1894y7";
const ORDER_HOURS_COL = "text_mm2b57xq";
export const ORDER_GROUP_ID_COL = "text_mm19b9b4";
export const ORDER_GROUP_LINK_COL = "link_mm19z5sm";
export const ORDER_GROUP_COUNT_COL = "numeric_mm2m1j11";
const ORDER_GROUP_PHONES_COL = "long_text_mm47zaxp";

const SUB_ARTIST_REL_COL = "board_relation_mm18r4da";
const SUB_ATTENDANCE_COL = "color_mm18bjdk";
const SUB_CANDIDACY_COL = "color_mm1q61p2";
export const SUB_GROUP_STATUS_COL = "color_mm19ft6c";

const ARTIST_PHONE_COL = "phone_mm18x459";

// ─── סטטוס "נמצא בקבוצה?" ברישום ───────────────────────────────────────────
export const GROUP_STATUS = {
  IN: "בקבוצה",
  INVITED: "הוזמן לקבוצה",
  UNREACHABLE: "לא ניתן להוסיף",
  NOT_IN: "לא בקבוצה",
  REMOVED: "הוצא מהקבוצה",
  /** התווית הישנה של Make: רק אומרת שהיה ניסיון הוספה */
  LEGACY_ADDED: "נוסף לקבוצת הווצאפ",
} as const;

export const ATTENDED_LABEL = "הגיע";
export const NOT_ATTENDED_LABEL = "לא הגיע";

/** הבדיקה הקובעת לאישור הגעה: 21:00 שעון ישראל בערב האירוע. */
const FINAL_CHECK_HOUR = 21;
const ACTIVE_HOURS = { from: 8, to: 21 };

// ─── מתג: כבוי / בדיקה / פעיל ─────────────────────────────────────────────
// נשמר בסופאבייס (app_settings.whatsapp_groups) ומשתנה בכפתור במסך "קבוצות וואטסאפ".
//   off  — האפליקציה לא נוגעת בוואטסאפ; Make עובד כרגיל.
//   test — רק הזמנות שברשימת הבדיקה מטופלות מהאפליקציה; כל השאר ב-Make.
//   on   — האפליקציה מטפלת בכל ההזמנות; תרחישי Make של הקבוצות כבויים.
// WHATSAPP_GROUPS_MODE=disabled ב-Vercel הוא מתג חירום שגובר על הכל.

export type GroupsMode = "off" | "test" | "on";
export interface GroupsSettings {
  mode: GroupsMode;
  testOrderIds: string[];
}
const SETTINGS_KEY = "whatsapp_groups";
let settingsCache: { at: number; value: GroupsSettings } | null = null;

export async function getGroupsSettings(fresh = false): Promise<GroupsSettings> {
  const off: GroupsSettings = { mode: "off", testOrderIds: [] };
  if (process.env.WHATSAPP_GROUPS_MODE?.trim().toLowerCase() === "disabled") return off;
  if (!isGreenApiConfigured()) return off;
  if (!fresh && settingsCache && Date.now() - settingsCache.at < 15000) return settingsCache.value;
  try {
    const raw = await getAppSetting<Partial<GroupsSettings>>(SETTINGS_KEY);
    const mode: GroupsMode = raw?.mode === "on" || raw?.mode === "test" ? raw.mode : "off";
    const value = { mode, testOrderIds: (raw?.testOrderIds ?? []).map(String).filter((id) => /^\d+$/.test(id)) };
    settingsCache = { at: Date.now(), value };
    return value;
  } catch (err) {
    console.error("[whatsapp-groups] settings read failed — treating as off", err);
    return off;
  }
}

export async function saveGroupsSettings(value: GroupsSettings, updatedBy: string): Promise<void> {
  await setAppSetting(SETTINGS_KEY, value, updatedBy);
  settingsCache = { at: Date.now(), value };
}

/** האם האפליקציה (ולא Make) מטפלת בוואטסאפ של ההזמנה הזו. */
export async function isGroupsActiveForOrder(orderId: string): Promise<boolean> {
  const s = await getGroupsSettings();
  return s.mode === "on" || (s.mode === "test" && s.testOrderIds.includes(String(orderId)));
}

/** להצגת התגיות במסך הניהול: כל מצב חוץ מכבוי. */
export async function isGroupsUiEnabled(): Promise<boolean> {
  return (await getGroupsSettings()).mode !== "off";
}

// ─── זמן ישראל ─────────────────────────────────────────────────────────────
export function israelNow(now = new Date()): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: parseInt(get("hour"), 10) };
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDdMmYyyy(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

// ─── קריאות מאנדיי ─────────────────────────────────────────────────────────
interface GroupOrder {
  id: string;
  name: string;
  date: string;
  status: string;
  location: string;
  hours: string;
  groupId: string;
  groupLink: string;
  subitems: GroupSubitem[];
}

interface GroupSubitem {
  id: string;
  name: string;
  artistId: string | null;
  candidacyApproved: boolean;
  candidacyRejected: boolean;
  /** ערך פנימי: "מאושר" / "נדחה" / תווית ביטול / "" */
  attendance: string;
  groupStatus: string;
}

const ORDER_COLUMNS = [
  ORDER_DATE_COL,
  ORDER_STATUS_COL,
  ORDER_LOCATION_COL,
  ORDER_HOURS_COL,
  ORDER_GROUP_ID_COL,
  ORDER_GROUP_LINK_COL,
];
const SUB_COLUMNS = [SUB_ARTIST_REL_COL, SUB_ATTENDANCE_COL, SUB_CANDIDACY_COL, SUB_GROUP_STATUS_COL];

const ORDER_FIELDS = `
  id
  name
  column_values(ids: ${JSON.stringify(ORDER_COLUMNS)}) { ${MONDAY_COLUMN_VALUE_FIELDS} }
  subitems {
    id
    name
    column_values(ids: ${JSON.stringify(SUB_COLUMNS)}) { ${MONDAY_COLUMN_VALUE_FIELDS} }
  }
`;

function linkUrl(value: string | null | undefined): string {
  if (!value) return "";
  try {
    const parsed = JSON.parse(value);
    return typeof parsed?.url === "string" ? parsed.url : "";
  } catch {
    return "";
  }
}

function toGroupOrder(item: MondayItem): GroupOrder {
  const dateCol = getColumnValue(item, ORDER_DATE_COL);
  return {
    id: item.id,
    name: item.name,
    date: parseMondayDateValue(dateCol?.value) || (dateCol?.text ?? "").slice(0, 10),
    status: getColumnValue(item, ORDER_STATUS_COL)?.text ?? "",
    location: getColumnValue(item, ORDER_LOCATION_COL)?.text ?? "",
    hours: (getColumnValue(item, ORDER_HOURS_COL)?.text ?? "").trim(),
    groupId: (getColumnValue(item, ORDER_GROUP_ID_COL)?.text ?? "").trim(),
    groupLink: linkUrl(getColumnValue(item, ORDER_GROUP_LINK_COL)?.value),
    subitems: (item.subitems ?? []).map((sub) => {
      const col = (id: string) => sub.column_values.find((c) => c.id === id);
      const candidacy = (col(SUB_CANDIDACY_COL)?.text ?? "").trim();
      return {
        id: sub.id,
        name: sub.name,
        artistId: getLinkedItemIdsAsNumbers(col(SUB_ARTIST_REL_COL))[0]?.toString() ?? null,
        candidacyApproved: isMondayCandidacyApproved(candidacy),
        candidacyRejected: candidacy.includes("נדח"),
        attendance: mapMondayAttendanceToInternal(col(SUB_ATTENDANCE_COL)?.text ?? ""),
        groupStatus: (col(SUB_GROUP_STATUS_COL)?.text ?? "").trim(),
      };
    }),
  };
}

async function getGroupOrder(orderId: string): Promise<GroupOrder | null> {
  const data = await mondayQuery<{ items: MondayItem[] }>(`query { items(ids: [${orderId}]) { ${ORDER_FIELDS} } }`);
  const item = data.items?.[0];
  return item ? toGroupOrder(item) : null;
}

/** הזמנות שתאריך האירוע שלהן בטווח (כולל), בלי מבוטלות. */
async function getGroupOrdersByDateRange(from: string, to: string): Promise<GroupOrder[]> {
  const orders: GroupOrder[] = [];
  let cursor: string | null = null;
  do {
    const page: { cursor: string | null; items: MondayItem[] } = cursor
      ? (
          await mondayQuery<{ next_items_page: { cursor: string | null; items: MondayItem[] } }>(
            `query ($c: String!) { next_items_page(limit: 100, cursor: $c) { cursor items { ${ORDER_FIELDS} } } }`,
            { c: cursor }
          )
        ).next_items_page
      : (
          await mondayQuery<{ boards: { items_page: { cursor: string | null; items: MondayItem[] } }[] }>(
            `query ($from: String!, $to: String!) {
              boards(ids: [${BOARDS.ORDERS}]) {
                items_page(limit: 100, query_params: { rules: [{ column_id: "${ORDER_DATE_COL}", compare_value: [$from, $to], operator: between }] }) {
                  cursor
                  items { ${ORDER_FIELDS} }
                }
              }
            }`,
            { from, to }
          )
        ).boards[0].items_page;
    for (const item of page.items) {
      const order = toGroupOrder(item);
      if (order.date >= from && order.date <= to && !order.status.includes("בוטל")) orders.push(order);
    }
    cursor = page.cursor;
  } while (cursor);
  return orders;
}

async function getArtistPhones(artistIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = [...new Set(artistIds)].filter(Boolean);
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const data = await mondayQuery<{ items: MondayItem[] }>(
      `query { items(ids: [${chunk.join(",")}]) { id name column_values(ids: ["${ARTIST_PHONE_COL}"]) { id text value } } }`
    );
    for (const item of data.items ?? []) {
      const phone = normalizeIsraeliPhone(getColumnValue(item, ARTIST_PHONE_COL)?.text);
      if (phone) map.set(item.id, phone);
    }
  }
  return map;
}

async function getArtistContact(artistId: string | null): Promise<{ name: string; phone: string } | null> {
  if (!artistId) return null;
  const data = await mondayQuery<{ items: MondayItem[] }>(
    `query { items(ids: [${artistId}]) { id name column_values(ids: ["${ARTIST_PHONE_COL}"]) { id text value } } }`
  );
  const item = data.items?.[0];
  if (!item) return null;
  return { name: item.name, phone: normalizeIsraeliPhone(getColumnValue(item, ARTIST_PHONE_COL)?.text) };
}

async function changeColumns(boardId: number, itemId: string, values: Record<string, unknown>): Promise<void> {
  await mondayQuery(
    `mutation ($b: ID!, $i: ID!, $v: JSON!) {
      change_multiple_column_values(board_id: $b, item_id: $i, column_values: $v, create_labels_if_missing: true) { id }
    }`,
    { b: String(boardId), i: itemId, v: JSON.stringify(values) }
  );
}

async function setGroupStatus(subitemId: string, label: string): Promise<void> {
  await changeColumns(BOARDS.SUBITEMS, subitemId, { [SUB_GROUP_STATUS_COL]: { label } });
}

// ─── הודעות (הנוסח הקיים מ-Make) ───────────────────────────────────────────
function eventLines(order: GroupOrder): string {
  return `📍 מיקום: ${order.location}\n📅 תאריך: ${formatDdMmYyyy(order.date)}\n🕐 שעה: ${order.hours}`;
}

function assignedAddedMessage(name: string, order: GroupOrder, link: string): string {
  return `היי ${name} 👋\nשובצת לאירוע!\n${eventLines(order)}\nצירפנו אותך לקבוצת הוואטסאפ של האירוע. אנא ודא/י שאת/ה בקבוצה, כדי שהמנהלים ידעו שאישרת את הגעתך.\nההימצאות בקבוצה מהווה אישור סופי.\nאם לא מצאת את הקבוצה, אפשר להצטרף כאן:\n${link}\nבהצלחה! 🙏`;
}

function assignedInviteMessage(name: string, order: GroupOrder, link: string): string {
  return `היי ${name} 👋\nשובצת לאירוע!\n${eventLines(order)}\nאנא הצטרפ/י לקבוצת הוואטסאפ של האירוע על מנת לאפשר למנהלים לדעת שאישרת הגעתך לאירוע.\nההצטרפות מהווה אישור סופי\n${link}\nבהצלחה! 🙏`;
}

function rejectedMessage(name: string, order: GroupOrder): string {
  return `היי ${name} 👋\nתודה על הגשת המועמדות לאירוע —\nאך לצערנו מועמדותך לא אושרה הפעם.\n${eventLines(order)}\nנשמח לראותך באירועים הבאים! 🙏`;
}

// ─── יצירת קבוצה ───────────────────────────────────────────────────────────
function groupAdminPhones(): string[] {
  return (process.env.WHATSAPP_GROUP_ADMIN_PHONES ?? "")
    .split(",")
    .map((p) => normalizeIsraeliPhone(p))
    .filter(Boolean);
}

async function ensureGroup(order: GroupOrder): Promise<{ groupId: string; link: string }> {
  if (order.groupId) {
    if (order.groupLink) return { groupId: order.groupId, link: order.groupLink };
    const data = await getGroupData(order.groupId);
    return { groupId: order.groupId, link: data.groupInviteLink ?? "" };
  }
  // קריאה חוזרת לפני יצירה: אולי אישור מקביל כבר יצר קבוצה
  const fresh = await getGroupOrder(order.id);
  if (fresh?.groupId) return ensureGroup(fresh);

  const admins = groupAdminPhones();
  const groupName = order.name.includes("|") ? order.name : `${order.name} | ${order.date}`;
  const created = await createGroup(groupName, admins);
  await changeColumns(BOARDS.ORDERS, order.id, {
    [ORDER_GROUP_ID_COL]: created.chatId,
    [ORDER_GROUP_LINK_COL]: { url: created.groupInviteLink, text: "לינק לקבוצת הווצאפ" },
  });
  await logAutomation({ source: SOURCE, action: "create_group", orderId: order.id, orderName: order.name, groupId: created.chatId, details: { groupName } });

  for (const phone of admins) {
    await setGroupAdmin(created.chatId, phone).catch((err) =>
      logAutomation({ source: SOURCE, action: "set_admin", ok: false, orderId: order.id, orderName: order.name, groupId: created.chatId, phone, error: String(err) })
    );
  }
  const picture = process.env.WHATSAPP_GROUP_PICTURE_URL?.trim();
  if (picture) {
    await setGroupPictureFromUrl(created.chatId, picture).catch((err) =>
      logAutomation({ source: SOURCE, action: "set_picture", ok: false, orderId: order.id, orderName: order.name, groupId: created.chatId, error: String(err) })
    );
  }
  return { groupId: created.chatId, link: created.groupInviteLink };
}

// ─── אירועים מהמערכת ───────────────────────────────────────────────────────

/** אישור מועמדות או שיבוץ ידני. לא זורק: כשל נרשם בלוג, והשיבוץ עצמו כבר נשמר. */
export async function handleCandidacyApproved(orderId: string, subitemId: string): Promise<void> {
  if (!(await isGroupsActiveForOrder(orderId))) return;
  try {
    const order = await getGroupOrder(orderId);
    const sub = order?.subitems.find((s) => s.id === subitemId);
    if (!order || !sub) throw new Error("הזמנה או רישום לא נמצאו");
    const artist = await getArtistContact(sub.artistId);
    const phone = artist?.phone ?? "";
    const name = artist?.name || sub.name;
    if (!phone) {
      await setGroupStatus(subitemId, GROUP_STATUS.UNREACHABLE);
      await logAutomation({ source: SOURCE, action: "add", ok: false, orderId, orderName: order.name, artistName: name, subitemId, artistId: sub.artistId, error: "אין מספר טלפון לאומן" });
      return;
    }

    const { groupId, link } = await ensureGroup(order);
    const members = groupPhones(await getGroupData(groupId));
    let added = members.has(phone);
    if (!added) {
      added = await addGroupParticipant(groupId, phone).catch(() => false);
    }

    if (added) {
      await setGroupStatus(subitemId, GROUP_STATUS.IN);
      await sendMessage(phone, assignedAddedMessage(name, order, link));
      await logAutomation({ source: SOURCE, action: "add", orderId, orderName: order.name, artistName: name, subitemId, artistId: sub.artistId, phone, groupId });
      return;
    }

    const onWhatsapp = await checkWhatsapp(phone).catch(() => true);
    if (!onWhatsapp) {
      await setGroupStatus(subitemId, GROUP_STATUS.UNREACHABLE);
      await logAutomation({ source: SOURCE, action: "add", ok: false, orderId, orderName: order.name, artistName: name, subitemId, artistId: sub.artistId, phone, groupId, error: "המספר לא רשום בוואטסאפ" });
      return;
    }
    await sendMessage(phone, assignedInviteMessage(name, order, link));
    await setGroupStatus(subitemId, GROUP_STATUS.INVITED);
    await logAutomation({ source: SOURCE, action: "invite", orderId, orderName: order.name, artistName: name, subitemId, artistId: sub.artistId, phone, groupId, details: { reason: "add_blocked" } });
  } catch (err) {
    await logAutomation({ source: SOURCE, action: "add", ok: false, orderId, subitemId, error: String(err) });
  }
}

/** דחיית מועמדות: הודעת דחייה, והוצאה מהקבוצה אם הוא שם. */
export async function handleCandidacyRejected(orderId: string, subitemId: string): Promise<void> {
  if (!(await isGroupsActiveForOrder(orderId))) return;
  try {
    const order = await getGroupOrder(orderId);
    const sub = order?.subitems.find((s) => s.id === subitemId);
    if (!order || !sub) throw new Error("הזמנה או רישום לא נמצאו");
    const artist = await getArtistContact(sub.artistId);
    if (!artist?.phone) throw new Error("אין מספר טלפון לאומן");
    await sendMessage(artist.phone, rejectedMessage(artist.name || sub.name, order));
    await logAutomation({ source: SOURCE, action: "reject_message", orderId, orderName: order.name, artistName: artist.name || sub.name, subitemId, artistId: sub.artistId, phone: artist.phone });
    await removeFromGroup(order, sub, artist.phone);
  } catch (err) {
    await logAutomation({ source: SOURCE, action: "reject", ok: false, orderId, subitemId, error: String(err) });
  }
}

/** ביטול רישום על ידי מנהל: הוצאה מהקבוצה, בלי הודעה (הביטול נעשה מול המנהל). */
export async function handleRegistrationCancelled(orderId: string, subitemId: string): Promise<void> {
  if (!(await isGroupsActiveForOrder(orderId))) return;
  try {
    const order = await getGroupOrder(orderId);
    const sub = order?.subitems.find((s) => s.id === subitemId);
    if (!order || !sub) throw new Error("הזמנה או רישום לא נמצאו");
    const artist = await getArtistContact(sub.artistId);
    if (!artist?.phone) throw new Error("אין מספר טלפון לאומן");
    await removeFromGroup(order, sub, artist.phone);
  } catch (err) {
    await logAutomation({ source: SOURCE, action: "remove", ok: false, orderId, subitemId, error: String(err) });
  }
}

async function removeFromGroup(order: GroupOrder, sub: GroupSubitem, phone: string): Promise<void> {
  if (!order.groupId) return;
  const members = groupPhones(await getGroupData(order.groupId));
  if (!members.has(phone)) {
    if (sub.groupStatus) await setGroupStatus(sub.id, GROUP_STATUS.REMOVED);
    return;
  }
  const removed = await removeGroupParticipant(order.groupId, phone);
  if (removed) await setGroupStatus(sub.id, GROUP_STATUS.REMOVED);
  await logAutomation({ source: SOURCE, action: "remove", ok: removed, orderId: order.id, orderName: order.name, artistName: sub.name, subitemId: sub.id, artistId: sub.artistId, phone, groupId: order.groupId, error: removed ? null : "Green API לא אישר הוצאה" });
}

// ─── בדיקה תקופתית ─────────────────────────────────────────────────────────

export interface OrderSyncResult {
  orderId: string;
  orderName?: string;
  date: string;
  approved: number;
  inGroup: number;
  notInGroup: number;
  /** בקבוצה בלי מועמדות מאושרת (לא מוציאים אוטומטית) */
  inGroupNotApproved: number;
  attendanceMarked: number;
  statusChanges: number;
  /** dryRun: מה היה משתנה */
  planned?: string[];
  error?: string;
}

/** בודק הזמנה אחת מול הקבוצה שלה. לא זורק. dryRun: רק מחשב מה היה משתנה, בלי לכתוב כלום. */
export async function syncOrderGroup(
  orderId: string,
  opts: { now?: Date; dryRun?: boolean } = {}
): Promise<OrderSyncResult> {
  const order = await getGroupOrder(orderId).catch(() => null);
  if (!order) {
    return { orderId, date: "", approved: 0, inGroup: 0, notInGroup: 0, inGroupNotApproved: 0, attendanceMarked: 0, statusChanges: 0, error: "הזמנה לא נמצאה" };
  }
  return syncLoadedOrder(order, opts.now ?? new Date(), opts.dryRun ?? false);
}

async function syncLoadedOrder(order: GroupOrder, now: Date, dryRun = false): Promise<OrderSyncResult> {
  const result: OrderSyncResult = {
    orderId: order.id,
    orderName: order.name,
    date: order.date,
    approved: 0,
    inGroup: 0,
    notInGroup: 0,
    inGroupNotApproved: 0,
    attendanceMarked: 0,
    statusChanges: 0,
    ...(dryRun ? { planned: [] as string[] } : {}),
  };
  const plan = (line: string) => result.planned?.push(line);
  if (!order.groupId) {
    result.error = "אין קבוצה להזמנה";
    return result;
  }
  try {
    const { date: today, hour } = israelNow(now);
    const isEventDay = today === order.date;
    // הבדיקה הקובעת: ערב האירוע (21:00). אם היא התפספסה, משלימים ביומיים שאחרי לפי הבדיקה האחרונה ביום האירוע.
    const isEveningCheck = isEventDay && hour >= FINAL_CHECK_HOUR;
    const isLateFallback = today > order.date;

    const members = groupPhones(await getGroupData(order.groupId));
    const phones = await getArtistPhones(order.subitems.map((s) => s.artistId ?? ""));
    const presence = await getGroupPresence(order.id).catch(() => new Map<string, GroupPresenceRow>());
    const nowIso = now.toISOString();
    const rows: Partial<GroupPresenceRow>[] = [];

    for (const sub of order.subitems) {
      const phone = sub.artistId ? phones.get(sub.artistId) ?? "" : "";
      const inGroup = Boolean(phone && members.has(phone));
      const cancelled = sub.attendance !== "" && sub.attendance !== "מאושר" && sub.attendance !== "נדחה";

      if (!sub.candidacyApproved || cancelled) {
        if (inGroup) {
          result.inGroupNotApproved++;
          plan(`${sub.name}: בקבוצה בלי מועמדות מאושרת (לא מוציאים אוטומטית)`);
        }
        continue;
      }
      result.approved++;
      if (inGroup) result.inGroup++;
      else result.notInGroup++;
      if (!phone) plan(`${sub.name}: אין מספר טלפון תקין לאומן`);

      // סטטוס הקבוצה ברישום
      let nextStatus: string | null = null;
      if (inGroup && sub.groupStatus !== GROUP_STATUS.IN) nextStatus = GROUP_STATUS.IN;
      if (!inGroup && (sub.groupStatus === GROUP_STATUS.IN || sub.groupStatus === GROUP_STATUS.LEGACY_ADDED || sub.groupStatus === "")) {
        nextStatus = GROUP_STATUS.NOT_IN;
      }
      if (nextStatus) {
        if (dryRun) plan(`${sub.name}: "${sub.groupStatus || "ריק"}" ← "${nextStatus}"`);
        else await setGroupStatus(sub.id, nextStatus);
        result.statusChanges++;
      }

      // מצב עזר לאישור הגעה
      const prev = presence.get(sub.id);
      // seen_on_event_day = היה בקבוצה בבדיקה האחרונה של יום האירוע (נדרס בכל בדיקה באותו יום).
      // יציאה מהקבוצה אחרי האירוע לא משנה את אישור ההגעה.
      const seenOnEventDay = isEventDay ? inGroup : prev?.seen_on_event_day ?? false;
      const checkedOnEventDay = (prev?.checked_on_event_day ?? false) || isEventDay;
      let attendanceMarked = prev?.attendance_marked ?? null;

      if ((isEveningCheck || isLateFallback) && !attendanceMarked && sub.attendance === "") {
        if (checkedOnEventDay) {
          const label = seenOnEventDay ? ATTENDED_LABEL : NOT_ATTENDED_LABEL;
          if (dryRun) {
            plan(`${sub.name}: אישור הגעה ← "${label}"`);
          } else {
            await changeColumns(BOARDS.SUBITEMS, sub.id, { [SUB_ATTENDANCE_COL]: { label } });
            await logAutomation({ source: SOURCE, action: "attendance", orderId: order.id, orderName: order.name, artistName: sub.name, subitemId: sub.id, artistId: sub.artistId, phone, groupId: order.groupId, details: { label, inGroupOnEventEvening: seenOnEventDay, fallback: !isEveningCheck } });
          }
          attendanceMarked = label;
          result.attendanceMarked++;
        } else {
          // לא נבדק ביום האירוע (למשל המערכת הופעלה אחריו) — לא מנחשים, משאירים למנהל
          attendanceMarked = "skipped";
          if (dryRun) plan(`${sub.name}: אישור הגעה לא יסומן (לא הייתה בדיקה ביום האירוע)`);
          else await logAutomation({ source: SOURCE, action: "attendance", ok: false, orderId: order.id, orderName: order.name, artistName: sub.name, subitemId: sub.id, error: "לא הייתה בדיקה ביום האירוע" });
        }
      }

      rows.push({
        subitem_id: sub.id,
        order_id: order.id,
        order_name: order.name,
        artist_name: sub.name,
        event_date: order.date || null,
        phone: phone || null,
        in_group: inGroup,
        seen_on_event_day: seenOnEventDay,
        checked_on_event_day: checkedOnEventDay,
        first_seen_at: prev?.first_seen_at ?? (inGroup ? nowIso : null),
        last_seen_at: inGroup ? nowIso : prev?.last_seen_at ?? null,
        last_checked_at: nowIso,
        attendance_marked: attendanceMarked,
      });
    }

    if (dryRun) {
      plan(`ספירה בהזמנה ← ${result.inGroup}`);
      return result;
    }
    await upsertGroupPresence(rows);
    await changeColumns(BOARDS.ORDERS, order.id, {
      [ORDER_GROUP_COUNT_COL]: String(result.inGroup),
      [ORDER_GROUP_PHONES_COL]: { text: [...members].join(",") },
    });
    await logAutomation({ source: SOURCE, action: "check", orderId: order.id, orderName: order.name, groupId: order.groupId, details: { ...result } });
  } catch (err) {
    result.error = String(err);
    if (!dryRun) {
      await logAutomation({ source: SOURCE, action: "check", ok: false, orderId: order.id, orderName: order.name, groupId: order.groupId, error: String(err) });
    }
  }
  return result;
}

export interface ScheduledSyncResult {
  skipped?: string;
  mode?: GroupsMode;
  dryRun?: boolean;
  today?: string;
  hour?: number;
  orders: OrderSyncResult[];
}

/**
 * הבדיקה המתוזמנת: אירועים מלפני יומיים (השלמת אישור הגעה) ועד שבוע קדימה.
 * פעיל → כל ההזמנות בטווח; בדיקה → רק הזמנות הבדיקה; כבוי → כלום.
 * רצה רק בשעות היום (08:00–21:59) אלא אם force. dryRun עובד בכל מצב ולא כותב כלום.
 */
export async function runScheduledSync(
  opts: { force?: boolean; now?: Date; dryRun?: boolean } = {}
): Promise<ScheduledSyncResult> {
  const dryRun = opts.dryRun ?? false;
  const settings = await getGroupsSettings(true);
  if (!dryRun && settings.mode === "off") return { skipped: "המתג כבוי", mode: settings.mode, orders: [] };
  if (!isGreenApiConfigured()) return { skipped: "Green API לא מוגדר", mode: settings.mode, orders: [] };
  const now = opts.now ?? new Date();
  const { date: today, hour } = israelNow(now);
  if (!dryRun && !opts.force && (hour < ACTIVE_HOURS.from || hour > ACTIVE_HOURS.to)) {
    return { skipped: "מחוץ לשעות היום", mode: settings.mode, today, hour, orders: [] };
  }

  let orders: GroupOrder[];
  if (!dryRun && settings.mode === "test") {
    orders = (await Promise.all(settings.testOrderIds.map((id) => getGroupOrder(id).catch(() => null)))).filter(
      (o): o is GroupOrder => Boolean(o)
    );
  } else {
    orders = await getGroupOrdersByDateRange(addDays(today, -2), addDays(today, 7));
  }

  const results: OrderSyncResult[] = [];
  for (const order of orders) {
    if (!order.groupId) continue;
    results.push(await syncLoadedOrder(order, now, dryRun));
  }
  return { mode: settings.mode, dryRun, today, hour, orders: results };
}
