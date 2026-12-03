# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start development server
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
```

No test suite is configured.

## Environment Setup

Copy `.env.local.example` to `.env.local`:

| Variable | Required | Description |
|---|---|---|
| `MONDAY_API_TOKEN` | ✅ | Monday.com API token (Profile → Developers → API) |
| `JWT_SECRET` | ✅ | Random string for signing session cookies |
| `NEXT_PUBLIC_URL` | — | Public base URL for absolute redirects |
| `ADMIN_CANDIDACY_APPROVED_WEBHOOK_URL` | — | POST target when admin approves/rejects candidacy (not sent for orders the WhatsApp groups switch covers) |
| `WHATSAPP_GROUPS_MODE` | — | Only `disabled` means anything: hard lock that keeps groups off regardless of the admin switch. The real switch (off / test / on) lives in Supabase `app_settings.whatsapp_groups` and is changed from `/admin/whatsapp` |
| `MAKE_API_TOKEN` / `MAKE_ZONE` | for groups | Make API (eu1). Switching to "on" stops Make scenarios 5244361 + 5381642 first (aborts if it can't); leaving "on" starts them again |
| `GREEN_API_ID_INSTANCE` / `GREEN_API_TOKEN` | for groups | Green API instance (same one Make uses) |
| `WHATSAPP_GROUP_ADMIN_PHONES` | for groups | Comma-separated phones made admins of new event groups |
| `WHATSAPP_GROUP_PICTURE_URL` | — | Picture for new event groups |
| `WHATSAPP_SYNC_SECRET` | for groups | Bearer secret for `/api/cron/whatsapp-groups` (called hourly by Supabase pg_cron) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | for groups | Supabase (Frankfurt): `automation_log` + `group_presence` only; Monday stays the source of truth |

## Architecture

This is a **Next.js 15 App Router** app (Hebrew/RTL) for managing artist registrations for events. The backend is entirely **Monday.com** — there is no database. All data is read from and written to Monday.com boards via GraphQL.

### Data Layer (`src/lib/monday.ts`)

All Monday.com interaction lives here. Key board IDs:

```ts
BOARDS = {
  ARTISTS:       5092847546,   // Artist master data and credentials
  ORDERS:        5092847547,   // Event orders
  SUBITEMS:      5092847598,   // Registrations (subitems of ORDERS items)
  ISSUE_REPORTS: 5094343821,   // User-submitted bug/issue reports
}
```

All column IDs are hardcoded strings in `monday.ts`. Notable columns:

**ORDERS board:** `color_mm18ej76` = order status, `numeric_mm185aw7` = artists required, `numeric_mm18d914` = artists assigned, `numeric_mm387qc7` = ODT required, `numeric_mm3b6rnr` = ODT assigned.

**SUBITEMS board:** `board_relation_mm18r4da` = linked artist, `color_mm18bjdk` = attendance status, `color_mm1q61p2` = candidacy status.

Order status constants (used as filter values and in mutations):
- `STATUS_OPEN` = `"בתהליך שיבוץ"`
- `STATUS_CANDIDACY_CLOSED` = `"סגירת קבלת מועמדויות"`
- `STATUS_ASSIGNMENT_DONE` = `"הסתיים השיבוץ"`
- `STATUS_CANCELLED` = `"בוטל"`

**Capacity rule:** an order closes to new artist registrations when `assignedCount >= Math.ceil(requiredCount * 1.5)`.

Dropdown column values from Monday are returned as double-stringified JSON in the `value` field. Use `parseDropdownLabel()` when reading dropdown columns.

### Auth (`src/lib/auth.ts` + `src/middleware.ts`)

- Login validates credentials against the Artists board
- On success, a **JWT** (HS256, 7-day expiry) is set as an HttpOnly cookie named `session`
- `SessionUser` shape: `{ id, name, role, status, location? }` where `role` is one of `"אומן"`, `"ODT"`, `"אומן+ODT"`, `"מנהל"`, `"מנהל אומן"` (see `src/lib/roles.ts`)
- Two independent questions are derived from the role, never compare the string directly: `isAdmin(role)` (admin screens + `/api/admin/*`) and `getRegistrationRoles(role)` (which registration roles the user may pick: `"מנהל אומן"` → `["אומן"]`, `"אומן+ODT"` → both, `"מנהל"` → none)
- The proxy refreshes status and role from Monday on every protected request and re-issues the JWT; a failed/empty Monday read keeps the JWT's role (never demotes)
- Middleware (`src/proxy.ts`) protects `/orders`, `/my-registrations`, `/admin` — redirecting to `/` if unauthenticated
- `/admin` requires `isAdmin(role)`; `/orders`, `/my-registrations`, `/invoices` require `canRegisterForEvents(role)`
- Registration role per order: `resolveRegistrationRole()` — explicit `role` in the request when the user has both and the order needs both, otherwise derived. Admin manual assign uses the same resolver.
- **Magic link:** `GET /api/magic-link?id=<artistMondayItemId>` creates a session without credentials (for external flows)

### Page/Component Pattern

Each page follows this split:
- `page.tsx` — Server component: reads session via `getSession()`, enforces auth, passes user to client
- `*Client.tsx` — Client component: all UI state, data fetching via `fetch()` to API routes

### API Routes (`src/app/api/`)

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/auth` | POST/DELETE | — | Login / Logout |
| `/api/magic-link` | GET | — | Passwordless auth via artist Monday ID |
| `/api/orders` | GET | ✅ | Open orders filtered by role and location |
| `/api/register` | POST/DELETE | ✅ | Register / Unregister for an order |
| `/api/my-registrations` | GET | ✅ | Artist's own registration history |
| `/api/admin/orders` | GET | Admin | All orders with subitems |
| `/api/admin/confirm` | PATCH | Admin | Approve/reject candidacy or attendance |
| `/api/admin/assign` | POST | Admin | Manually assign an artist to an order |
| `/api/admin/assignable-artists` | GET | Admin | Artists eligible for a given order |
| `/api/profile/location` | PATCH | ✅ | Update artist's location preference |
| `/api/profile/location/options` | GET | ✅ | Available location dropdown options |
| `/api/report-issue` | POST | ✅ | Submit a bug/issue to ISSUE_REPORTS board |
| `/api/account-recovery` | POST | — | Phone-based recovery via Make.com webhook |
| `/api/admin/whatsapp-groups` | POST | Admin | "בדוק עכשיו": sync one order with its WhatsApp group (`dryRun` allowed in any mode) |
| `/api/admin/whatsapp-groups/mode` | GET/POST | Switch owner (`src/lib/groupsSwitchAccess.ts`) | Read / change the groups switch (off / test + order ids / on with confirm "הפעל") |
| `/api/admin/whatsapp-groups/dry-run` | POST | Switch owner | Read-only run over the week's events: what would change, writes nothing |
| `/api/cron/whatsapp-groups` | GET | Bearer | Hourly group sync + automatic attendance (in the group at the 21:00 check on the event evening; leaving afterwards does not matter) |

**WhatsApp groups** (`src/lib/whatsappGroups.ts`, behind the switch on `/admin/whatsapp`: off = Make handles groups; test = the app handles only the listed orders; on = the app handles all and Make's group scenarios are off): approve/manual assign → add to the order's group (create if missing) and always send a private message with the group link ("make sure you're in" when added, "join here" when blocked); reject → rejection message + remove; admin cancel → remove. Group status lives in subitem `color_mm19ft6c`, count in order `numeric_mm2m1j11`. Every action is logged to Supabase `automation_log`, viewable at the Netlify site in `automation-dashboard/`.

### Registration & Assignment Flow

**Self-registration (artist):**
1. Artist registers → `createSubitem()` (two mutations: create + set `board_relation`)
2. `updateAssignedCount()` increments the numeric assigned column
3. If `assignedCount >= Math.ceil(requiredCount * 1.5)` → `updateOrderStatus(STATUS_ASSIGNMENT_DONE)`

**Manual assignment (admin):**
1. Admin POSTs `/api/admin/assign` with `orderId` + `artistId`
2. Server validates: artist is active, order not cancelled/done, no duplicate
3. Creates subitem, increments count, auto-approves candidacy (`updateCandidacyConfirmation`)
4. Fires webhook to `ADMIN_CANDIDACY_APPROVED_WEBHOOK_URL`

**Confirmation (admin):**
- `PATCH /api/admin/confirm` handles both candidacy status (`color_mm1q61p2`) and attendance status (`color_mm18bjdk`)
- Approving candidacy also checks for date conflicts: if the same artist is already approved for another order on the same date, approval is blocked
- Fires webhook on approve/reject

**Webhook payload** (sent to `ADMIN_CANDIDACY_APPROVED_WEBHOOK_URL`):
```ts
{
  event: "candidacy_approved" | "candidacy_rejected",
  decidedAt: string,        // ISO timestamp
  admin: { id, name },
  order: AdminOrderDto,
  registration: AdminOrderSubitem,
  artist: { id, name, statusText } | null,
}
```

### Styling

Tailwind CSS with custom component classes in `src/app/globals.css`:
- `.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-success`
- `.card` — white rounded-xl card with border and shadow
- `.input-field` — styled form input

Status color convention: blue = registered/active, green = available/approved, orange = almost full/pending, red = full/rejected.

All UI text is Hebrew. `HEBREW_MONTHS` array for date display is duplicated across client files — update all occurrences when editing date logic.
