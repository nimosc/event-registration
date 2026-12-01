/**
 * מילוי "מועד הגשה" ו"תאריכי אירועים" לבקשות תשלום קיימות בלוח החשבוניות.
 * - מועד הגשה: מתי נוצרה הרשומה ב-Monday (שעון ישראל). נכתב רק אם ריק.
 * - תאריכי אירועים: תאריכי ההזמנות שב-order_ids_json (או בקישור להזמנה). נכתב רק אם ריק.
 *
 *   npx tsx scripts/backfill-invoice-dates.ts            → dry-run: מה ייכתב
 *   npx tsx scripts/backfill-invoice-dates.ts --apply    → כותב
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnv() {
  const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("="); if (eq === -1) continue;
    const k = t.slice(0, eq).trim(); let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(k in process.env) || !process.env[k]) process.env[k] = v;
  }
}
loadEnv();

const APPLY = process.argv.includes("--apply");

type Col = { id: string; text: string | null; value: string | null };
type Item = { id: string; name: string; created_at: string; column_values: Col[] };

async function main() {
  const m = await import("../src/lib/monday");
  const SUBMITTED = m.INVOICE_SUBMITTED_DATE_COLUMN_ID;
  const EVENTS = m.INVOICE_EVENT_DATES_COLUMN_ID;
  const ORDER_IDS = "text_mm3ptnez";
  const ORDER_REL = "board_relation_mm3pnfdw";
  const cols = [SUBMITTED, EVENTS, ORDER_IDS, ORDER_REL].map((c) => `"${c}"`).join(", ");

  // כל הפריטים בלוח (עם דפדוף)
  const items: Item[] = [];
  let cursor: string | null = null;
  do {
    const data: { boards?: Array<{ items_page: { cursor: string | null; items: Item[] } }>; next_items_page?: { cursor: string | null; items: Item[] } } =
      cursor
        ? await m.mondayQuery(
            `query ($c: String!) { next_items_page(limit: 200, cursor: $c) { cursor items { id name created_at column_values(ids: [${cols}]) { id text value } } } }`,
            { c: cursor }
          )
        : await m.mondayQuery(
            `query ($b: [ID!]) { boards(ids: $b) { items_page(limit: 200) { cursor items { id name created_at column_values(ids: [${cols}]) { id text value } } } } }`,
            { b: [String(m.BOARDS.INVOICES)] }
          );
    const page: { cursor: string | null; items: Item[] } = cursor ? data.next_items_page! : data.boards![0].items_page;
    items.push(...page.items);
    cursor = page.cursor;
  } while (cursor);

  const col = (it: Item, id: string) => it.column_values.find((c) => c.id === id);
  const orderIdsOf = (it: Item): string[] => {
    try {
      const parsed = JSON.parse(col(it, ORDER_IDS)?.text || "") as Array<string | number>;
      if (Array.isArray(parsed) && parsed.length) return parsed.map(String);
    } catch { /* fallback */ }
    return m.getLinkedItemIdsFromColumn(col(it, ORDER_REL) as never);
  };

  // תאריכי ההזמנות, בקבוצות של 100
  const allOrderIds = [...new Set(items.flatMap(orderIdsOf))];
  const orderDate = new Map<string, string>();
  for (let i = 0; i < allOrderIds.length; i += 100) {
    const batch = allOrderIds.slice(i, i + 100);
    const data = await m.mondayQuery<{ items: Array<{ id: string; column_values: Col[] }> }>(
      `query { items(ids: [${batch.join(",")}], limit: 100) { id column_values(ids: ["date_mm18mqn2"]) { id text value } } }`
    );
    for (const o of data.items ?? []) {
      const c = o.column_values[0];
      const d = m.parseMondayDateValue(c?.value) || c?.text || "";
      if (d) orderDate.set(String(o.id), d);
    }
  }

  let toWrite = 0, skipped = 0, missingOrders = 0;
  for (const it of items) {
    const values: Record<string, unknown> = {};
    if (!col(it, SUBMITTED)?.text) {
      const submitted = new Date(it.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
      values[SUBMITTED] = { date: submitted };
    }
    if (!col(it, EVENTS)?.text) {
      const ids = orderIdsOf(it);
      const dates = ids.map((id) => orderDate.get(id) || "").filter(Boolean);
      if (ids.length && dates.length < ids.length) missingOrders++;
      const text = m.formatInvoiceEventDates(dates);
      if (text) values[EVENTS] = text;
    }
    if (!Object.keys(values).length) { skipped++; continue; }
    toWrite++;
    const sub = (values[SUBMITTED] as { date?: string } | undefined)?.date ?? "—";
    console.log(`${it.id}  ${it.name.padEnd(40)}  הגשה: ${sub.padEnd(10)}  אירועים: ${values[EVENTS] ?? "—"}`);
    if (APPLY) {
      await m.mondayQuery(
        `mutation ($b: ID!, $i: ID!, $v: JSON!) { change_multiple_column_values(board_id: $b, item_id: $i, column_values: $v) { id } }`,
        { b: String(m.BOARDS.INVOICES), i: it.id, v: JSON.stringify(values) }
      );
    }
  }
  console.log(`\n${items.length} items · ${toWrite} ${APPLY ? "updated" : "to update"} · ${skipped} already filled · ${missingOrders} with some order dates missing`);
  if (!APPLY) console.log("(dry-run — run with --apply)");
}
main().catch((e) => { console.error("FATAL:", (e as Error).message); process.exit(1); });
