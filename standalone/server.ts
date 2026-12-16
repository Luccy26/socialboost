// SocialBoost standalone production server (Railway / Render / any Docker host).
//
// Runs the exact same action handlers as the Muse artifact
// (server/src/actions.ts) against Postgres via DATABASE_URL, and serves the
// built client. Environment:
//   PORT               port to listen on (Railway/Render inject this; default 3000)
//   DATABASE_URL       postgres://… connection string (required in production).
//                      On Railway set it to the reference variable
//                      ${{Postgres.DATABASE_URL}} on the app service.
//   SESSION_SECRET     >= 32 chars; peppers password hashing (see below).
//                      Do not rotate it after users exist, or no stored
//                      password hash will verify anymore.
//   PUBLIC_BASE_URL    optional https URL of the deployed site; when empty,
//                      RAILWAY_PUBLIC_DOMAIN (Railway) or RENDER_EXTERNAL_URL
//                      (Render) is used to activate referral links automatically.
//   NODE_ENV           "production" enables fail-fast env checks.
//   BREVO_API_KEY      optional; with BREVO_SENDER_EMAIL enables automatic
//   BREVO_SENDER_EMAIL email verification links sent via Brevo. The sender
//                      address must be a verified sender in Brevo. When
//                      either is missing, registration still works and
//                      verification falls back to manual admin approval.
//
// A sqlite build (STANDALONE_DB=sqlite, see build.ts) exists only for local
// smoke tests; DATABASE_URL then is a file path. Never deploy that variant:
// the host filesystem is ephemeral and free services cannot attach disks.
import { join, normalize } from "node:path";
import { SQL } from "bun";
import { Database } from "bun:sqlite";
import { drizzle as drizzlePg } from "drizzle-orm/bun-sql";
import { drizzle as drizzleSqlite } from "drizzle-orm/bun-sqlite";
import { Actions } from "../server/src/actions";
import type { StandaloneAction } from "./sdk-shim";

declare const __DB_DIALECT__: "pg" | "sqlite";
const DIALECT = __DB_DIALECT__;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT ?? 3000);
const SESSION_SECRET = process.env.SESSION_SECRET ?? "";

function failFast(message: string): never {
  console.error(`[socialboost] ${message}`);
  process.exit(1);
}

if (IS_PRODUCTION && DIALECT !== "pg") {
  failFast("Build sqlite hanya untuk tes lokal, bukan production. Build ulang tanpa STANDALONE_DB=sqlite.");
}
if (IS_PRODUCTION && SESSION_SECRET.length < 32) {
  failFast("SESSION_SECRET wajib diisi minimal 32 karakter di production.");
}
if (!IS_PRODUCTION && SESSION_SECRET.length < 32) {
  console.warn(
    "[socialboost] SESSION_SECRET kosong/pendek: pepper kata sandi nonaktif (hanya untuk dev lokal).",
  );
}

// ---------------------------------------------------------------- database

const PG_DDL = [
  `CREATE TABLE IF NOT EXISTS users (
     id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL, salt TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'user', referral_code TEXT NOT NULL UNIQUE,
     referred_by INTEGER, balance BIGINT NOT NULL DEFAULT 0,
     advertiser_balance BIGINT NOT NULL DEFAULT 0,
     total_earned BIGINT NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'active',
     email_verified INTEGER NOT NULL DEFAULT 0,
     email_verify_token_hash TEXT NOT NULL DEFAULT '',
     email_verify_expires_at BIGINT NOT NULL DEFAULT 0,
     email_verify_sent_at BIGINT NOT NULL DEFAULT 0,
     referral_bonus_paid INTEGER NOT NULL DEFAULT 0,
     failed_logins INTEGER NOT NULL DEFAULT 0,
     locked_until BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tasks (
     id SERIAL PRIMARY KEY, platform TEXT NOT NULL, title TEXT NOT NULL,
     description TEXT NOT NULL, reward BIGINT NOT NULL,
     est_minutes INTEGER NOT NULL DEFAULT 2, target_url TEXT NOT NULL DEFAULT '',
     proof_hint TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
     popular INTEGER NOT NULL DEFAULT 0, quota INTEGER NOT NULL DEFAULT 0,
     campaign_id INTEGER, order_id INTEGER,
     created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS completions (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, task_id INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'in_progress', proof TEXT NOT NULL DEFAULT '',
     reward BIGINT NOT NULL, created_at BIGINT NOT NULL,
     submitted_at BIGINT, reviewed_at BIGINT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS completions_one_active_per_task
     ON completions (user_id, task_id) WHERE status != 'rejected'`,
  // Worker linked social accounts: an approved account per platform is
  // required before starting tasks there; proof_image is the profile
  // screenshot as a data URL. CREATE TABLE IF NOT EXISTS is safe on the
  // existing Railway database (no data touched).
  `CREATE TABLE IF NOT EXISTS linked_accounts (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL,
     platform TEXT NOT NULL, username TEXT NOT NULL,
     proof_image TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'pending',
     admin_note TEXT NOT NULL DEFAULT '',
     created_at BIGINT NOT NULL, reviewed_at BIGINT,
     reviewed_by INTEGER)`,
  `CREATE INDEX IF NOT EXISTS linked_accounts_user_platform_idx
     ON linked_accounts (user_id, platform, id)`,
  `CREATE INDEX IF NOT EXISTS linked_accounts_status_idx
     ON linked_accounts (status, id)`,
  `CREATE TABLE IF NOT EXISTS transactions (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL,
     amount BIGINT NOT NULL, description TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'completed', created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS withdrawals (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, amount BIGINT NOT NULL,
     method TEXT NOT NULL, account_name TEXT NOT NULL,
     account_number TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
     transfer_proof TEXT NOT NULL DEFAULT '',
     created_at BIGINT NOT NULL, reviewed_at BIGINT)`,
  `CREATE TABLE IF NOT EXISTS notifications (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL,
     body TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
     created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS tickets (
     id SERIAL PRIMARY KEY, user_id INTEGER, name TEXT NOT NULL,
     email TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'lainnya',
     subject TEXT NOT NULL, message TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open', created_at BIGINT NOT NULL,
     updated_at BIGINT NOT NULL DEFAULT 0)`,
  // Follow-up messages in a support ticket conversation (the opening
  // message stays on tickets.message, so old tickets keep working).
  `CREATE TABLE IF NOT EXISTS ticket_messages (
     id SERIAL PRIMARY KEY, ticket_id INTEGER NOT NULL,
     sender_user_id INTEGER,
     sender_role TEXT NOT NULL DEFAULT 'user',
     sender_name TEXT NOT NULL DEFAULT '',
     body TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ticket_messages_ticket_id_idx
     ON ticket_messages (ticket_id, id)`,
  `CREATE TABLE IF NOT EXISTS settings (
     id INTEGER PRIMARY KEY, min_withdraw BIGINT NOT NULL DEFAULT 10000,
     public_base_url TEXT NOT NULL DEFAULT '',
     support_email TEXT NOT NULL DEFAULT '',
     support_telegram_url TEXT NOT NULL DEFAULT 'https://t.me/socialboostind',
     support_telegram_seeded INTEGER NOT NULL DEFAULT 0,
     topup_instructions TEXT NOT NULL DEFAULT '')`,
  // Note: only id and min_withdraw are named here — on existing
  // deployments, later columns (public_base_url, support_email,
  // support_telegram_url, topup_instructions, services_seeded) do not
  // exist yet when this DDL runs; they are added by the ALTERs in
  // initialize() afterwards and take their defaults. Naming any of them
  // here crashes startup on an old database before the server ever
  // listens (Railway healthcheck).
  `INSERT INTO settings (id, min_withdraw)
     VALUES (1, 10000) ON CONFLICT (id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS campaign_services (
     service_key TEXT PRIMARY KEY, price_per_1000 BIGINT NOT NULL,
     updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS campaigns (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL,
     service_key TEXT NOT NULL, platform TEXT NOT NULL,
     target_url TEXT NOT NULL, quantity INTEGER NOT NULL,
     fulfilled INTEGER NOT NULL DEFAULT 0,
     price_per_1000 BIGINT NOT NULL, unit_price BIGINT NOT NULL,
     reward_per_unit BIGINT NOT NULL, total_cost BIGINT NOT NULL,
     refunded_amount BIGINT NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'active',
     created_at BIGINT NOT NULL, finished_at BIGINT)`,
  `CREATE TABLE IF NOT EXISTS advertiser_topups (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL,
     amount BIGINT NOT NULL, method TEXT NOT NULL,
     account_name TEXT NOT NULL DEFAULT '',
     account_number TEXT NOT NULL DEFAULT '',
     bank_name TEXT NOT NULL DEFAULT '',
     qr_image TEXT NOT NULL DEFAULT '', proof TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'pending',
     created_at BIGINT NOT NULL, reviewed_at BIGINT)`,
  // Admin payment accounts shown automatically at checkout (manual
  // transfer destination per method; no gateway). Empty until admin
  // fills them in Panel Admin → Metode Pembayaran. QRIS needs no row:
  // it defaults to the owner's bundled QRIS image (ULTRAMANSHOP) and
  // active; qr_image holds an admin replacement image as a data URL.
  `CREATE TABLE IF NOT EXISTS payment_methods (
     method TEXT PRIMARY KEY,
     account_name TEXT NOT NULL DEFAULT '',
     account_number TEXT NOT NULL DEFAULT '',
     bank_name TEXT NOT NULL DEFAULT '',
     qr_image TEXT NOT NULL DEFAULT '',
     active INTEGER NOT NULL DEFAULT 0,
     updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS advertiser_transactions (
     id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL,
     amount BIGINT NOT NULL, description TEXT NOT NULL,
     campaign_id INTEGER, order_id INTEGER, created_at BIGINT NOT NULL)`,
  // Manual ordering system. provider_* columns are reserved for a future
  // Provider API integration and stay null while fulfillment is manual.
  `CREATE TABLE IF NOT EXISTS services (
     id SERIAL PRIMARY KEY, slug TEXT NOT NULL UNIQUE, platform TEXT NOT NULL,
     name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
     price_per_1000 BIGINT NOT NULL, min_quantity INTEGER NOT NULL DEFAULT 10,
     max_quantity INTEGER NOT NULL DEFAULT 10000,
     target_hint TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
     sort_order INTEGER NOT NULL DEFAULT 0,
     fulfillment_type TEXT NOT NULL DEFAULT 'manual',
     provider_id TEXT, provider_service_id TEXT,
     provider_price_per_1000 BIGINT,
     created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (
     id SERIAL PRIMARY KEY, order_code TEXT NOT NULL UNIQUE,
     user_id INTEGER NOT NULL, service_id INTEGER,
     service_slug TEXT NOT NULL, service_name TEXT NOT NULL,
     platform TEXT NOT NULL, target_url TEXT NOT NULL,
     quantity INTEGER NOT NULL, price_per_1000 BIGINT NOT NULL,
     total_price BIGINT NOT NULL,
     status TEXT NOT NULL DEFAULT 'awaiting_payment',
     payment_method TEXT,
     payment_account_name TEXT NOT NULL DEFAULT '',
     payment_account_number TEXT NOT NULL DEFAULT '',
     payment_bank_name TEXT NOT NULL DEFAULT '',
     payment_qr_image TEXT NOT NULL DEFAULT '',
     payment_proof TEXT NOT NULL DEFAULT '',
     payment_submitted_at BIGINT, payment_verified_at BIGINT,
     payment_verified_by INTEGER, admin_note TEXT NOT NULL DEFAULT '',
     refund_amount BIGINT NOT NULL DEFAULT 0, refund_method TEXT,
     refund_note TEXT NOT NULL DEFAULT '', refunded_at BIGINT,
     fulfillment_type TEXT NOT NULL DEFAULT 'manual',
     provider_id TEXT, provider_order_id TEXT, provider_status TEXT,
     provider_charge BIGINT, start_count INTEGER, remains INTEGER,
     created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
     completed_at BIGINT)`,
  `CREATE TABLE IF NOT EXISTS order_payments (
     id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL,
     user_id INTEGER NOT NULL, method TEXT NOT NULL,
     amount BIGINT NOT NULL, proof TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'pending',
     gateway TEXT, gateway_reference TEXT,
     verified_by INTEGER, verified_at BIGINT,
     created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS order_status_history (
     id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL,
     from_status TEXT, to_status TEXT NOT NULL,
     actor_user_id INTEGER, note TEXT NOT NULL DEFAULT '',
     created_at BIGINT NOT NULL)`,
];

const SQLITE_DDL = PG_DDL.map((stmt) =>
  stmt
    .replaceAll("SERIAL PRIMARY KEY", "INTEGER PRIMARY KEY AUTOINCREMENT")
    .replaceAll("BIGINT", "INTEGER")
    .replace("ON CONFLICT (id) DO NOTHING", "ON CONFLICT (id) DO NOTHING"),
);

type DbHandle = {
  db: unknown;
  exec: (statement: string) => Promise<void>;
  ping: () => Promise<void>;
  setPublicBaseUrlIfEmpty: (url: string) => Promise<void>;
};

function openDatabase(): DbHandle {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (DIALECT === "pg") {
    if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
      failFast(
        "DATABASE_URL wajib berupa connection string Postgres (postgres://…). Di Railway, isi variabel ini dengan reference ${{Postgres.DATABASE_URL}}; di Render diisi otomatis dari database Blueprint.",
      );
    }
    // prepare:false keeps the app compatible with transaction-mode
    // poolers (e.g. Neon's pooled endpoint) if DATABASE_URL is ever
    // pointed at an external Postgres; max:5 is plenty for one instance.
    const client = new SQL({ url: databaseUrl, max: 5, prepare: false });
    return {
      db: drizzlePg(client),
      exec: async (statement) => {
        await client.unsafe(statement);
      },
      ping: async () => {
        await client`SELECT 1`;
      },
      setPublicBaseUrlIfEmpty: async (url) => {
        await client.unsafe(
          "UPDATE settings SET public_base_url = $1 WHERE id = 1 AND public_base_url = ''",
          [url],
        );
      },
    };
  }
  const path = databaseUrl.replace(/^file:/, "") || "./socialboost-dev.db";
  const sqlite = new Database(path, { create: true });
  sqlite.exec("PRAGMA journal_mode = WAL;");
  return {
    db: drizzleSqlite(sqlite),
    exec: async (statement) => {
      sqlite.exec(statement);
    },
    ping: async () => {
      sqlite.query("SELECT 1").get();
    },
    setPublicBaseUrlIfEmpty: async (url) => {
      sqlite
        .query("UPDATE settings SET public_base_url = ? WHERE id = 1 AND public_base_url = ''")
        .run(url);
    },
  };
}

const handle = openDatabase();
const ctx = {
  db: () => handle.db,
  invalidateQueries: () => {},
};

async function initialize(): Promise<void> {
  for (const statement of DIALECT === "pg" ? PG_DDL : SQLITE_DDL) {
    await handle.exec(statement);
  }
  // Existing deployments predate some columns; add them idempotently.
  const extraColumns: Array<[string, string]> = [
    ["settings", "public_base_url TEXT NOT NULL DEFAULT ''"],
    ["settings", "support_email TEXT NOT NULL DEFAULT ''"],
    // Official Telegram support link; defaults to the owner's link
    // https://t.me/socialboostind so the Chat Telegram button shows out
    // of the box. Admin can change/clear it in Panel Admin.
    [
      "settings",
      "support_telegram_url TEXT NOT NULL DEFAULT 'https://t.me/socialboostind'",
    ],
    ["settings", "support_telegram_seeded INTEGER NOT NULL DEFAULT 0"],
    ["settings", "topup_instructions TEXT NOT NULL DEFAULT ''"],
    // Support ticket conversations: category + last-activity timestamp on
    // existing tickets (ticket_messages itself is CREATE TABLE IF NOT
    // EXISTS above, safe on existing databases).
    ["tickets", "category TEXT NOT NULL DEFAULT 'lainnya'"],
    ["tickets", "updated_at BIGINT NOT NULL DEFAULT 0"],
    ["users", "status TEXT NOT NULL DEFAULT 'active'"],
    ["users", "referral_bonus_paid INTEGER NOT NULL DEFAULT 0"],
    ["users", "advertiser_balance BIGINT NOT NULL DEFAULT 0"],
    ["tasks", "campaign_id INTEGER"],
    ["settings", "services_seeded INTEGER NOT NULL DEFAULT 0"],
    ["advertiser_transactions", "order_id INTEGER"],
    // Payment-account snapshot columns (payment_methods table itself is
    // CREATE TABLE IF NOT EXISTS above, safe on existing databases).
    ["orders", "payment_account_name TEXT NOT NULL DEFAULT ''"],
    ["orders", "payment_account_number TEXT NOT NULL DEFAULT ''"],
    ["orders", "payment_bank_name TEXT NOT NULL DEFAULT ''"],
    ["advertiser_topups", "account_name TEXT NOT NULL DEFAULT ''"],
    ["advertiser_topups", "account_number TEXT NOT NULL DEFAULT ''"],
    ["advertiser_topups", "bank_name TEXT NOT NULL DEFAULT ''"],
    // QRIS image columns (payment_methods/orders/advertiser_topups already
    // exist on live deployments without them; added idempotently here).
    ["payment_methods", "qr_image TEXT NOT NULL DEFAULT ''"],
    ["orders", "payment_qr_image TEXT NOT NULL DEFAULT ''"],
    ["advertiser_topups", "qr_image TEXT NOT NULL DEFAULT ''"],
    // Linked-account snapshot on completions (linked_accounts table itself
    // is CREATE TABLE IF NOT EXISTS above, safe on existing databases).
    ["completions", "linked_account_id INTEGER"],
    ["completions", "linked_username TEXT NOT NULL DEFAULT ''"],
    ["completions", "review_note TEXT NOT NULL DEFAULT ''"],
    // Manual admin email verification + grandfather marker, admin
    // transfer proof on withdrawals, and order->worker task assignment.
    ["users", "email_verified INTEGER NOT NULL DEFAULT 0"],
    ["settings", "email_verification_seeded INTEGER NOT NULL DEFAULT 0"],
    ["withdrawals", "transfer_proof TEXT NOT NULL DEFAULT ''"],
    ["tasks", "order_id INTEGER"],
    // Admin-set worker quota per task; 0 = unlimited, so every existing
    // task keeps working unchanged until admin sets a quota.
    ["tasks", "quota INTEGER NOT NULL DEFAULT 0"],
    // Automatic email verification via Brevo: only the token hash, its
    // expiry, and the last-send timestamp (resend cooldown) are stored.
    ["users", "email_verify_token_hash TEXT NOT NULL DEFAULT ''"],
    ["users", "email_verify_expires_at BIGINT NOT NULL DEFAULT 0"],
    ["users", "email_verify_sent_at BIGINT NOT NULL DEFAULT 0"],
  ];
  for (const [table, column] of extraColumns) {
    const definition =
      DIALECT === "pg" ? column : column.replaceAll("BIGINT", "INTEGER");
    if (DIALECT === "pg") {
      await handle.exec(
        `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${definition}`,
      );
    } else {
      try {
        await handle.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
      } catch {
        /* column already exists */
      }
    }
  }
  // One-time: apply the default official Telegram link to an existing
  // settings row that never had one filled (empty string from before the
  // default existed). A link admin already set is preserved, and once
  // seeded, an admin clearing the link is never refilled on restart.
  await handle.exec(
    `UPDATE settings
        SET support_telegram_url = CASE
              WHEN support_telegram_url = '' THEN 'https://t.me/socialboostind'
              ELSE support_telegram_url END,
            support_telegram_seeded = 1
      WHERE id = 1 AND support_telegram_seeded = 0`,
  );
  // One-time: accounts that existed before email verification are
  // grandfathered as verified so nobody already using the site gets
  // locked out of tasks/withdrawals. The marker stops later restarts
  // from auto-verifying new unverified registrations.
  await handle.exec(
    `UPDATE users SET email_verified = 1
      WHERE EXISTS (SELECT 1 FROM settings WHERE id = 1 AND email_verification_seeded = 0)`,
  );
  await handle.exec(
    "UPDATE settings SET email_verification_seeded = 1 WHERE id = 1 AND email_verification_seeded = 0",
  );
  // Manual fulfillment cap: no service may offer more than 10,000 units
  // per order, including rows seeded with the old 100,000 maximum.
  await handle.exec(
    "UPDATE services SET max_quantity = 10000 WHERE max_quantity > 10000",
  );
  // Tickets created before updated_at existed sort by their creation time.
  await handle.exec(
    "UPDATE tickets SET updated_at = created_at WHERE updated_at = 0",
  );
  // Seed the starter task catalog once (idempotent; no-op when tasks exist).
  const seed = (Actions as Record<string, StandaloneAction>).initializeCatalog;
  if (seed) await seed.handler(ctx as never, {} as never);

  // Activate referral links from the real deployed URL when known. Only
  // fills an empty value, so an admin-set URL is never overwritten.
  // Railway injects RAILWAY_PUBLIC_DOMAIN (hostname only, no scheme) once a
  // public domain is generated; Render injects RENDER_EXTERNAL_URL (full URL).
  const railwayDomain = (process.env.RAILWAY_PUBLIC_DOMAIN ?? "").trim();
  const candidate = (
    process.env.PUBLIC_BASE_URL ??
    (railwayDomain ? `https://${railwayDomain}` : undefined) ??
    process.env.RENDER_EXTERNAL_URL ??
    ""
  ).trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (parsed.protocol === "https:" || (isLocalhost && parsed.protocol === "http:")) {
        const url = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
        await handle.setPublicBaseUrlIfEmpty(url);
        console.log(`[socialboost] URL publik aktif untuk link referral: ${url}`);
      } else {
        console.warn("[socialboost] PUBLIC_BASE_URL/RAILWAY_PUBLIC_DOMAIN/RENDER_EXTERNAL_URL bukan https, diabaikan.");
      }
    } catch {
      console.warn("[socialboost] PUBLIC_BASE_URL/RAILWAY_PUBLIC_DOMAIN/RENDER_EXTERNAL_URL tidak valid, diabaikan.");
    }
  }
}

// ------------------------------------------------------- password peppering
// SESSION_SECRET peppers passwords before the handlers hash them with
// PBKDF2, so a leaked database alone is not enough to crack passwords
// offline. Applied consistently to register/login/changePassword.
const PEPPER_FIELDS: Record<string, string[]> = {
  register: ["password"],
  login: ["password"],
  changePassword: ["currentPassword", "newPassword"],
};

async function pepper(value: string): Promise<string> {
  if (SESSION_SECRET.length < 32) return value;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // Suffix guarantees the handler's letter+digit policy always passes.
  return `${hex}a1`;
}

// -------------------------------------------------------------- rate limit
const buckets = new Map<string, number[]>();
function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 10_000) buckets.clear();
  return hits.length > limit;
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

// ------------------------------------------------------------------- http
const CLIENT_DIR = join(import.meta.dir, "client");
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...SECURITY_HEADERS },
  });
}

async function handleAction(req: Request): Promise<Response> {
  const ip = clientIp(req);
  if (rateLimited(`all:${ip}`, 600, 60_000)) {
    return json({ error: "Terlalu banyak permintaan. Coba lagi sebentar." }, 429);
  }
  const length = Number(req.headers.get("content-length") ?? 0);
  // 2 MB: admin QRIS image replacement and worker linked-account profile
  // screenshots travel as data URLs in the action payload (server caps
  // each at 1.6M chars); everything else is far smaller.
  if (length > 2_097_152) return json({ error: "Permintaan terlalu besar." }, 413);

  let payload: { action?: unknown; args?: unknown };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "Format permintaan tidak valid." }, 400);
  }
  const name = typeof payload.action === "string" ? payload.action : "";
  // Catalog seeding runs internally at startup, never from the public API.
  if (name === "initializeCatalog") return json({ error: "Action tidak tersedia." }, 403);
  const action = (Actions as Record<string, StandaloneAction>)[name];
  if (!action) return json({ error: "Action tidak ditemukan." }, 404);

  if ((name === "login" || name === "register") && rateLimited(`auth:${ip}`, 30, 15 * 60_000)) {
    return json({ error: "Terlalu banyak percobaan masuk/daftar. Coba lagi dalam 15 menit." }, 429);
  }

  const parsed = action.request.safeParse(payload.args ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json({ error: issue?.message ?? "Data tidak valid." }, 400);
  }
  const args = parsed.data as Record<string, unknown>;
  for (const field of PEPPER_FIELDS[name] ?? []) {
    if (typeof args[field] === "string") args[field] = await pepper(args[field]);
  }

  try {
    const result = await action.handler(ctx as never, args as never);
    const checked = action.response.safeParse(result);
    if (!checked.success) {
      console.error(`[socialboost] respons action ${name} tidak sesuai skema`, checked.error);
      return json({ error: "Terjadi kesalahan di server. Coba lagi." }, 500);
    }
    return json({ data: checked.data });
  } catch (error) {
    console.error(`[socialboost] action ${name} gagal`, error);
    return json({ error: "Terjadi kesalahan di server. Coba lagi." }, 500);
  }
}

async function serveStatic(pathname: string): Promise<Response> {
  const decoded = decodeURIComponent(pathname);
  const relative = normalize(decoded).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]/, "");
  const filePath = join(CLIENT_DIR, relative === "" ? "index.html" : relative);
  if (!filePath.startsWith(CLIENT_DIR)) return json({ error: "Tidak ditemukan." }, 404);

  const file = Bun.file(filePath);
  if (await file.exists()) {
    const isAsset = relative.startsWith("assets/");
    return new Response(file, {
      headers: {
        ...SECURITY_HEADERS,
        "cache-control": isAsset
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      },
    });
  }
  // SPA fallback for extensionless paths (referral links arrive as /?ref=…).
  if (!relative.includes(".")) {
    const index = Bun.file(join(CLIENT_DIR, "index.html"));
    if (await index.exists()) {
      return new Response(index, {
        headers: { ...SECURITY_HEADERS, "cache-control": "no-cache" },
      });
    }
  }
  return json({ error: "Tidak ditemukan." }, 404);
}

await initialize();

const server = Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      try {
        await handle.ping();
        return json({ ok: true, db: DIALECT === "pg" ? "postgres" : "sqlite" });
      } catch {
        return json({ ok: false }, 503);
      }
    }
    if (url.pathname === "/actions") {
      if (req.method !== "POST") return json({ error: "Method tidak didukung." }, 405);
      return handleAction(req);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return json({ error: "Method tidak didukung." }, 405);
    }
    return serveStatic(url.pathname);
  },
});

console.log(
  `[socialboost] SocialBoost berjalan di http://0.0.0.0:${server.port} (db: ${DIALECT === "pg" ? "Postgres" : "SQLite dev"})`,
);
