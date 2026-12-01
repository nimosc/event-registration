/**
 * לוח החשבוניות: עמודות "מועד הגשה" ו"תאריכי אירועים", ושינוי שם "תאריך" → "חודש פעילות".
 *
 *   npx tsx scripts/setup-invoice-date-columns.ts            → מציג מה קיים ומה ייווצר
 *   npx tsx scripts/setup-invoice-date-columns.ts --apply    → יוצר / משנה שם (אידמפוטנטי)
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
const WANTED = [
  { title: "מועד הגשה", type: "date" },
  { title: "תאריכי אירועים", type: "text" },
] as const;
const MONTH_COLUMN_ID = "date";
const MONTH_COLUMN_TITLE = "חודש פעילות";

async function main() {
  const m = await import("../src/lib/monday");
  const boardId = String(m.BOARDS.INVOICES);
  const data = await m.mondayQuery<{ boards: Array<{ columns: Array<{ id: string; title: string; type: string }> }> }>(
    `query ($ids: [ID!]) { boards(ids: $ids) { columns { id title type } } }`,
    { ids: [boardId] }
  );
  const columns = data.boards[0]?.columns ?? [];

  const monthCol = columns.find((c) => c.id === MONTH_COLUMN_ID);
  if (monthCol && monthCol.title !== MONTH_COLUMN_TITLE) {
    console.log(`rename: "${monthCol.title}" (${MONTH_COLUMN_ID}) → "${MONTH_COLUMN_TITLE}"`);
    if (APPLY) {
      await m.mondayQuery(
        `mutation ($board: ID!, $col: String!, $title: String!) {
          change_column_title(board_id: $board, column_id: $col, title: $title) { id }
        }`,
        { board: boardId, col: MONTH_COLUMN_ID, title: MONTH_COLUMN_TITLE }
      );
    }
  } else {
    console.log(`ok: ${MONTH_COLUMN_ID} = "${monthCol?.title}"`);
  }

  for (const w of WANTED) {
    const existing = columns.find((c) => c.title === w.title);
    if (existing) { console.log(`exists: ${existing.id} "${w.title}" (${existing.type})`); continue; }
    if (!APPLY) { console.log(`create: "${w.title}" (${w.type})`); continue; }
    const res = await m.mondayQuery<{ create_column: { id: string } }>(
      `mutation ($board: ID!, $title: String!, $type: ColumnType!) {
        create_column(board_id: $board, title: $title, column_type: $type) { id }
      }`,
      { board: boardId, title: w.title, type: w.type }
    );
    console.log(`created: ${res.create_column.id} "${w.title}" (${w.type})`);
  }
  if (!APPLY) console.log("\n(dry-run — run with --apply)");
}
main().catch((e) => { console.error("FATAL:", (e as Error).message); process.exit(1); });
