/**
 * בדיקת המדדים מול נתונים אמיתיים — קריאה בלבד, לא כותב כלום ל-Monday.
 *
 *   npm run verify-metrics -- <artistItemId> [<artistItemId> ...] [--year=2026] [--month=11]
 *
 * MONDAY_API_TOKEN נלקח מהסביבה, או מ-.env / ../.env.local (האפליקציה הראשית).
 * לכל אומן: המדדים של הכרטיס, ובדיקה צולבת מול סריקה מלאה של לוחות הרישומים
 * והחשבוניות (בלי הקישורים החוזרים), כדי לוודא שלא חסר רישום או בקשה.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computeMetrics, invoiceAmount, invoicePeriodDate, isOwedDocument, isPaid } from "../shared/metrics";
import { BOARDS, INVOICE_COLUMNS, SUBITEM_COLUMNS } from "../shared/config";
import { fetchCardData, mondayQuery, type ServerEnv } from "../server/monday";

function loadEnv(): ServerEnv {
  const env: Record<string, string> = {};
  for (const file of [resolve(".env"), resolve("../.env.local")]) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^"|"$/g, "");
    }
  }
  return { ...env, ...process.env } as ServerEnv;
}

async function scanLinked(env: ServerEnv, boardId: number, relationCol: string, artistId: string): Promise<string[]> {
  type Page = { cursor: string | null; items: { id: string; column_values: { linked_item_ids?: string[] }[] }[] };
  const fields = `cursor items { id column_values(ids: ["${relationCol}"]) { ... on BoardRelationValue { linked_item_ids } } }`;
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    let page: Page;
    if (cursor) {
      page = (await mondayQuery<{ next_items_page: Page }>(env, `query { next_items_page(limit: 500, cursor: "${cursor}") { ${fields} } }`)).next_items_page;
    } else {
      page = (await mondayQuery<{ boards: { items_page: Page }[] }>(env, `query { boards(ids: [${boardId}]) { items_page(limit: 500) { ${fields} } } }`)).boards[0].items_page;
    }
    for (const it of page.items) if ((it.column_values[0]?.linked_item_ids ?? []).map(String).includes(artistId)) ids.push(it.id);
    cursor = page.cursor;
  } while (cursor);
  return ids;
}

const ils = (n: number) => `₪${n.toLocaleString("he-IL")}`;

async function main() {
  const args = process.argv.slice(2);
  const ids = args.filter((a) => /^\d+$/.test(a));
  const year = Number(args.find((a) => a.startsWith("--year="))?.slice(7) ?? new Date().getFullYear());
  const monthArg = args.find((a) => a.startsWith("--month="))?.slice(8);
  const month = monthArg ? Number(monthArg) : null;
  if (!ids.length) {
    console.error("usage: verify-metrics <artistItemId> [...] [--year=YYYY] [--month=M]");
    process.exit(1);
  }
  const env = loadEnv();

  for (const id of ids) {
    const data = await fetchCardData(env, id);
    const m = computeMetrics(data, { year, month });
    const [scanSubs, scanInvs] = await Promise.all([
      scanLinked(env, BOARDS.SUBITEMS, SUBITEM_COLUMNS.ARTIST_RELATION, id),
      scanLinked(env, BOARDS.INVOICES, INVOICE_COLUMNS.ARTIST_RELATION, id),
    ]);
    const regSet = new Set(data.registrations.map((r) => r.subitemId));
    const invSet = new Set(data.invoices.map((i) => i.id));
    const missingRegs = scanSubs.filter((x) => !regSet.has(x));
    const missingInvs = scanInvs.filter((x) => !invSet.has(x));

    console.log(`\n══ ${data.artist.name} (${id}) · סוג עוסק: ${data.artist.taxStatus || "—"} · תקופה: ${month ? `${month}/` : ""}${year} · היום ${data.today}`);
    console.log(`   נתונים: ${data.registrations.length} רישומים, ${data.invoices.length} בקשות תשלום (כל התקופות)`);
    console.log(`   בדיקה צולבת מול סריקה מלאה: רישומים ${scanSubs.length} (חסרים ${missingRegs.length}), בקשות ${scanInvs.length} (חסרות ${missingInvs.length})`);
    console.log(`   שולם לאומן:         ${ils(m.paid.amount)} · ${m.paid.requests} בקשות`);
    console.log(`   חייב חשבונית/קבלה:  ${ils(m.owed.amount)} · ${m.owed.requests} בקשות · ${m.owed.months} חודשים`);
    console.log(`   פעילויות:            ${m.activities}`);
    console.log(`   אירוע אחרון:         ${m.lastEvent ? `${m.lastEvent.date} ${m.lastEvent.name} (${m.lastEvent.location})` : "—"}`);
    console.log(`   משובים:              ${m.feedback.enabled ? `${m.feedback.filled} מתוך ${m.feedback.required}` : "מוסתר (אין לוח משובים)"}`);
    console.log(`   פתוחות להעלאת מסמך: ${m.uploadable.length}`);
    console.log("   בקשות תשלום:");
    for (const inv of [...data.invoices].sort((a, b) => invoicePeriodDate(a).localeCompare(invoicePeriodDate(b)))) {
      const flags = [isPaid(inv) ? "שולם✓" : "", isOwedDocument(inv) ? "חסר מסמך!" : "", inv.hasAccountingFile ? "יש מסמך" : ""].filter(Boolean).join(" ");
      console.log(`     ${invoicePeriodDate(inv).slice(0, 7)}  ${ils(invoiceAmount(inv)).padEnd(9)} ${inv.paymentStatus.padEnd(12)} ${inv.submissionStatus.padEnd(18)} ${flags}`);
    }
    console.log("   אירועים בתקופה:");
    for (const r of m.rows) {
      console.log(`     ${r.reg.date}  ${r.reg.eventName.slice(0, 28).padEnd(28)} ${r.role.padEnd(6)} ${r.payment.label.padEnd(14)} ${r.counted ? "" : `(לא נספר: ${r.note})`}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
