import { defineAction, z, type ActionsModule, type SpaceDb } from "@hatch/space-sdk";
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import * as schema from "./schema";

const DEFAULT_MIN_WITHDRAW = 10000;
// Owner-provided official Telegram support link; the default value of the
// support_telegram_url setting (admin can change/clear it in Panel Admin).
const DEFAULT_SUPPORT_TELEGRAM_URL = "https://t.me/socialboostind";
const REFERRAL_BONUS = 500;
// Manual fulfillment by admin/workers cannot realistically serve huge
// orders, so one order is capped at 10,000 units whatever a service row
// saved earlier says.
const MAX_ORDER_QUANTITY = 10000;
const EMAIL_UNVERIFIED_MESSAGE =
  "Email belum terverifikasi. Akun yang belum terverifikasi tidak bisa mengerjakan tugas dan tidak bisa menarik saldo. Klik tautan verifikasi yang dikirim ke email kamu, atau kirim ulang dari banner di dashboard. Jika tetap gagal, minta admin memverifikasi lewat halaman Dukungan atau Telegram resmi SocialBoost.";

type Db = SpaceDb<typeof schema>;

// Passwords are hashed with PBKDF2-HMAC-SHA256 (100k iterations, per-user
// salt). Stored values carry a "pbkdf2$" prefix; hashes created by the older
// iterated-SHA256 scheme have no prefix, still verify, and are transparently
// upgraded to PBKDF2 on the next successful login.
const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(salt),
      iterations: PBKDF2_ITERATIONS,
    },
    key,
    256,
  );
  return `pbkdf2$${toHex(new Uint8Array(bits))}`;
}

async function legacyHashPassword(password: string, salt: string): Promise<string> {
  let value = `${salt}:${password}`;
  for (let i = 0; i < 2000; i++) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    value = toHex(new Uint8Array(buf));
  }
  return value;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyPassword(
  password: string,
  salt: string,
  storedHash: string,
): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  if (storedHash.startsWith("pbkdf2$")) {
    const hash = await hashPassword(password, salt);
    return { ok: timingSafeEqual(hash, storedHash), needsUpgrade: false };
  }
  const hash = await legacyHashPassword(password, salt);
  const ok = timingSafeEqual(hash, storedHash);
  return { ok, needsUpgrade: ok };
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function referralCodeFor(name: string): string {
  const base = name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "BOOST";
  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  return `${base}${suffix}`;
}

async function authUser(db: Db, token: string) {
  if (!token) return null;
  const sessions = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const session = sessions[0];
  if (!session) return null;
  // Sessions expire after 30 days.
  if (Date.now() - session.createdAt > SESSION_TTL_MS) {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
    return null;
  }
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, session.userId)).limit(1);
  const user = rows[0] ?? null;
  // A suspended account loses access immediately, even with an old token:
  // every action resolves the caller through here, so no endpoint (profile,
  // password change, tasks, wallet, admin) is reachable while suspended.
  if (user && user.status === "suspended") {
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    return null;
  }
  return user;
}

async function getSettingsRow(db: Db) {
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1)).limit(1);
  return rows[0] ?? null;
}

async function getMinWithdraw(db: Db): Promise<number> {
  const row = await getSettingsRow(db);
  // Rp10.000 is the floor: even a settings row saved with a lower value
  // (older admin form) can never make withdrawals below Rp10.000 valid.
  return Math.max(row?.minWithdraw ?? DEFAULT_MIN_WITHDRAW, DEFAULT_MIN_WITHDRAW);
}

// Normalizes an admin-supplied public base URL. Only https is accepted for a
// real deployment (http allowed for localhost testing); credentials, query
// strings, and fragments are rejected so referral links stay predictable.
function normalizePublicBaseUrl(raw: string): { url: string } | { error: string } {
  const value = raw.trim();
  if (!value) return { url: "" };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { error: "URL publik tidak valid. Contoh: https://socialboost.example.com" };
  }
  const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(isLocalhost && parsed.protocol === "http:")) {
    return { error: "URL publik harus memakai https:// agar link referral aman dibagikan." };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { error: "URL publik tidak boleh berisi kredensial, query (?…), atau fragment (#…)." };
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  return { url: `${parsed.origin}${path}` };
}

// Normalizes the admin-supplied official Telegram support contact. Admin
// may paste a username, @username, t.me/username, or a full t.me link
// (including a +invite link); only Telegram hosts are accepted so the
// "Chat Telegram" button can never point somewhere else. Empty stays empty
// (button hidden); the stored setting defaults to the owner's official
// link (DEFAULT_SUPPORT_TELEGRAM_URL) until admin changes/clears it.
function normalizeSupportTelegramUrl(raw: string): { url: string } | { error: string } {
  const value = raw.trim();
  if (!value) return { url: "" };
  const invalid = {
    error:
      "Link Telegram tidak valid. Isi username (mis. @socialboost) atau link https://t.me/username.",
  };
  let candidate = value;
  if (/^(t\.me|telegram\.me)\//i.test(candidate)) candidate = `https://${candidate}`;
  if (/^https?:\/\//i.test(candidate)) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      return invalid;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:" ||
      (host !== "t.me" && host !== "telegram.me") ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.search ||
      parsed.hash
    ) {
      return invalid;
    }
    const segment = parsed.pathname.replace(/^\/+|\/+$/g, "");
    if (/^\+[A-Za-z0-9_-]{8,}$/.test(segment)) return { url: `https://t.me/${segment}` };
    if (/^[A-Za-z0-9_]{5,32}$/.test(segment)) return { url: `https://t.me/${segment}` };
    return invalid;
  }
  const username = candidate.replace(/^@/, "");
  if (/^\+[A-Za-z0-9_-]{8,}$/.test(username)) return { url: `https://t.me/${username}` };
  if (/^[A-Za-z0-9_]{5,32}$/.test(username)) return { url: `https://t.me/${username}` };
  return invalid;
}

// Tasks must stay within social-platform policies: no bots, spam, fake
// accounts, bought engagement, or deceptive activity.
const BANNED_TASK_PATTERN =
  /\b(bot|spam|autolike|auto-like|auto like|akun palsu|fake account|beli follower|jual follower|beli like|jual like|phishing|hack|judi|slot online)\b/i;

function taskPolicyError(title: string, description: string): string | null {
  // Allow negated safety wording ("bukan spam", "tanpa bot") in instructions.
  const text = `${title} ${description}`.replace(
    /\b(bukan|tanpa|no|anti)[-\s]+(spam|bot)\b/gi,
    "",
  );
  if (BANNED_TASK_PATTERN.test(text)) {
    return "Tugas ini terindikasi melanggar kebijakan platform media sosial (bot/spam/akun palsu/engagement berbayar) dan tidak bisa diterbitkan.";
  }
  return null;
}

async function notify(db: Db, userId: number, title: string, body: string) {
  await db.insert(schema.notifications).values({
    userId,
    title,
    body,
    isRead: 0,
    createdAt: Date.now(),
  });
}

// In-website admin notifications: every new item that needs admin review
// (task proof, withdrawal, top-up, order payment, support ticket, linked
// account, unverified new user) notifies every admin, so it shows up in
// the bell, on the admin Dashboard, and as Panel Admin badges.
async function notifyAdmins(
  db: Db,
  excludeUserId: number | null,
  title: string,
  body: string,
) {
  const admins = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.role, "admin"));
  for (const admin of admins) {
    if (excludeUserId !== null && admin.id === excludeUserId) continue;
    await notify(db, admin.id, title, body);
  }
}

// Email verification gate (manual, no email service): unverified accounts
// cannot claim/start tasks and cannot withdraw. Admins are always treated
// as verified.
function emailVerified(user: typeof schema.users.$inferSelect): boolean {
  return user.role === "admin" || user.emailVerified === 1;
}
// ------------------------------------------------- automatic email verify
// When BREVO_API_KEY and BREVO_SENDER_EMAIL are set (Railway env vars),
// registration emails a verification link through Brevo's transactional
// API. Only the token's SHA-256 hash + expiry are stored, never the token
// itself. When the env vars are missing (or sending fails), registration
// still succeeds and verification falls back to manual admin approval in
// Panel Admin, exactly as before.
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;

function brevoConfig(): { apiKey: string; senderEmail: string } | null {
  const env =
    typeof process !== "undefined" && process.env ? process.env : {};
  const apiKey = (env.BREVO_API_KEY ?? "").trim();
  const senderEmail = (env.BREVO_SENDER_EMAIL ?? "").trim();
  if (!apiKey || !senderEmail) return null;
  return { apiKey, senderEmail };
}

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return toHex(new Uint8Array(buf));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Issues a fresh verification token for the user and emails the link via
// Brevo. Returns true only when Brevo accepted the email. A new token
// replaces any previous one, so old links stop working after a resend.
async function sendVerificationEmail(
  db: Db,
  user: typeof schema.users.$inferSelect,
): Promise<boolean> {
  const config = brevoConfig();
  if (!config) return false;
  const settings = await getSettingsRow(db);
  const base = (settings?.publicBaseUrl ?? "").replace(/\/+$/, "");
  if (!base) {
    console.error(
      "[socialboost] Email verifikasi tidak terkirim: publicBaseUrl belum diatur.",
    );
    return false;
  }
  const token = randomToken();
  const now = Date.now();
  await db
    .update(schema.users)
    .set({
      emailVerifyTokenHash: await sha256Hex(token),
      emailVerifyExpiresAt: now + EMAIL_VERIFY_TTL_MS,
      emailVerifySentAt: now,
    })
    .where(eq(schema.users.id, user.id));
  const link = `${base}/?verify=${token}`;
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": config.apiKey,
        "Content-Type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: "SocialBoost", email: config.senderEmail },
        to: [{ email: user.email, name: user.name }],
        subject: "Verifikasi email SocialBoost kamu",
        htmlContent:
          `<p>Halo ${escapeHtml(user.name)},</p>` +
          `<p>Terima kasih sudah mendaftar di SocialBoost. Klik tombol di bawah untuk memverifikasi email kamu:</p>` +
          `<p><a href="${link}" style="display:inline-block;padding:12px 24px;background:#f72585;color:#ffffff;border-radius:12px;text-decoration:none;font-weight:bold">Verifikasi Email</a></p>` +
          `<p>Atau buka tautan ini: <a href="${link}">${link}</a></p>` +
          `<p>Tautan berlaku 24 jam. Jika kamu tidak merasa mendaftar di SocialBoost, abaikan email ini.</p>`,
        textContent:
          `Halo ${user.name},\n\n` +
          `Terima kasih sudah mendaftar di SocialBoost. Buka tautan berikut untuk memverifikasi email kamu:\n${link}\n\n` +
          `Tautan berlaku 24 jam. Jika kamu tidak merasa mendaftar di SocialBoost, abaikan email ini.`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error(
        `[socialboost] Brevo menolak email verifikasi (HTTP ${response.status}).`,
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error("[socialboost] Gagal mengirim email verifikasi via Brevo.", error);
    return false;
  }
}


// -------------------------------------------------------- linked accounts
// Workers must link their own account per platform (Instagram, TikTok,
// YouTube, Telegram) and have it approved by admin before they can start
// tasks on that platform. Linking requires the username/handle plus a
// profile screenshot as ownership proof. Replacing an account is a new
// submission that needs fresh verification; the previously approved
// account stays usable until the replacement is approved.
const LINKED_PLATFORMS = ["instagram", "tiktok", "youtube", "telegram"] as const;
type LinkedPlatform = (typeof LINKED_PLATFORMS)[number];

const LINKED_PLATFORM_LABELS: Record<LinkedPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  telegram: "Telegram",
};

const LINKED_USERNAME_PATTERNS: Record<LinkedPlatform, RegExp> = {
  instagram: /^[A-Za-z0-9._]{1,30}$/,
  tiktok: /^[A-Za-z0-9._]{2,24}$/,
  youtube: /^[A-Za-z0-9._-]{3,30}$/,
  telegram: /^[A-Za-z0-9_]{5,32}$/,
};

// Accepts a bare username, @username, or a profile URL on the platform's
// own host, and returns the bare username (no @). Anything else is null.
function normalizeLinkedUsername(
  platform: LinkedPlatform,
  raw: string,
): string | null {
  let value = raw.trim();
  if (!value) return null;
  if (/^(https?:\/\/)?(www\.)?(instagram\.com|tiktok\.com|youtube\.com|t\.me|telegram\.me)\//i.test(value)) {
    try {
      const parsed = new URL(
        /^https?:\/\//i.test(value) ? value : `https://${value}`,
      );
      const segment = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
  }
  value = value.replace(/^@+/, "").trim();
  if (!LINKED_USERNAME_PATTERNS[platform].test(value)) return null;
  return value;
}

// Profile screenshots travel as data URLs (downscaled in the browser),
// same shape and cap as the admin QRIS replacement image.
const PROOF_IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const PROOF_IMAGE_MAX_CHARS = 1_600_000;

type LinkedAccountRow = typeof schema.linkedAccounts.$inferSelect;

async function linkedAccountsForUser(db: Db, userId: number) {
  return db
    .select()
    .from(schema.linkedAccounts)
    .where(eq(schema.linkedAccounts.userId, userId))
    .orderBy(desc(schema.linkedAccounts.id));
}

// The active linked account for a platform is the newest approved row; a
// newer pending replacement does not deactivate it until approved.
function activeLinkedAccount(
  rows: LinkedAccountRow[],
  platform: string,
): LinkedAccountRow | null {
  return (
    rows.find((r) => r.platform === platform && r.status === "approved") ??
    null
  );
}

// Gate for starting/submitting a task: returns the approved linked
// account, or an Indonesian error explaining what the worker must do.
// Legacy "website" campaign tasks are not one of the four platforms and
// keep working without a linked account.
async function requireLinkedAccount(
  db: Db,
  userId: number,
  platform: string,
): Promise<{ account: LinkedAccountRow | null } | { error: string }> {
  if (!LINKED_PLATFORMS.includes(platform as LinkedPlatform)) {
    return { account: null };
  }
  const label = LINKED_PLATFORM_LABELS[platform as LinkedPlatform];
  const rows = await linkedAccountsForUser(db, userId);
  const active = activeLinkedAccount(rows, platform);
  if (active) return { account: active };
  const latest = rows.find((r) => r.platform === platform);
  if (latest?.status === "pending") {
    return {
      error: `Akun ${label} kamu (@${latest.username}) masih Menunggu Verifikasi admin. Tugas ${label} bisa dimulai setelah penautan akun disetujui.`,
    };
  }
  if (latest?.status === "rejected") {
    return {
      error: `Penautan akun ${label} kamu ditolak admin. Tautkan ulang akun ${label} kamu dengan screenshot profil yang benar di halaman Akun Tertaut.`,
    };
  }
  return {
    error: `Kamu wajib menautkan akun ${label} kamu dulu di halaman Akun Tertaut dan menunggu persetujuan admin sebelum memulai tugas ${label}.`,
  };
}

const linkedAccountOut = z.object({
  id: z.number(),
  platform: z.string(),
  username: z.string(),
  proofImage: z.string(),
  status: z.string(),
  adminNote: z.string(),
  createdAt: z.number(),
  reviewedAt: z.number().nullable(),
});

function toLinkedAccountOut(row: LinkedAccountRow) {
  return {
    id: row.id,
    platform: row.platform,
    username: row.username,
    proofImage: row.proofImage,
    status: row.status,
    adminNote: row.adminNote,
    createdAt: row.createdAt,
    reviewedAt: row.reviewedAt,
  };
}

// ------------------------------------------------------------- advertiser
// Manual ordering system: buyers order a service, pay by manual transfer
// (DANA/OVO/GoPay/bank/QRIS) or from their verified advertiser balance, and an
// admin verifies payment before the order is processed by hand. There is
// deliberately no Provider API integration yet; the services/orders tables
// carry nullable provider_* columns so one can be connected later without
// rebuilding the schema. The catalog defaults below seed the services table
// once (prices carried over from the old campaign_services overrides); after
// that, admin manages services in the database. Legacy campaigns created by
// the previous system keep working until they finish or are cancelled.
const SERVICE_KEYS = [
  "website_traffic",
  "instagram_followers",
  "instagram_likes",
  "tiktok_followers",
  "tiktok_likes",
  "youtube_subscribers",
  "youtube_likes",
  "telegram_members",
] as const;
type ServiceKey = (typeof SERVICE_KEYS)[number];

const SERVICES: Record<
  ServiceKey,
  {
    label: string;
    platform: "instagram" | "tiktok" | "youtube" | "telegram" | "website";
    defaultPricePer1000: number;
    taskTitle: string;
    taskDescription: string;
    proofHint: string;
    estMinutes: number;
    hosts: string[]; // allowed target hosts (empty = any https site)
    targetHint: string;
  }
> = {
  website_traffic: {
    label: "Trafik ke situs",
    platform: "website",
    defaultPricePer1000: 100000,
    taskTitle: "Kunjungi situs tujuan",
    taskDescription:
      "Buka tautan situs tujuan, lihat isinya minimal 30 detik, lalu kirim bukti kunjunganmu.",
    proofHint: "Nama kamu + halaman yang kamu buka",
    estMinutes: 2,
    hosts: [],
    targetHint: "https://situs-kamu.com/halaman",
  },
  instagram_followers: {
    label: "Pengikut Instagram",
    platform: "instagram",
    defaultPricePer1000: 500000,
    taskTitle: "Follow akun Instagram tujuan",
    taskDescription:
      "Buka tautan tugas, follow akun Instagram tujuan, dan jangan unfollow minimal 7 hari.",
    proofHint: "Username Instagram kamu",
    estMinutes: 2,
    hosts: ["instagram.com"],
    targetHint: "https://www.instagram.com/username",
  },
  instagram_likes: {
    label: "Suka Instagram",
    platform: "instagram",
    defaultPricePer1000: 200000,
    taskTitle: "Like postingan Instagram tujuan",
    taskDescription: "Buka tautan postingan tujuan lalu tekan tombol like.",
    proofHint: "Username Instagram kamu",
    estMinutes: 1,
    hosts: ["instagram.com"],
    targetHint: "https://www.instagram.com/p/…",
  },
  tiktok_followers: {
    label: "Pengikut TikTok",
    platform: "tiktok",
    defaultPricePer1000: 500000,
    taskTitle: "Follow akun TikTok tujuan",
    taskDescription: "Buka tautan tugas, follow akun TikTok tujuan, dan pertahankan minimal 7 hari.",
    proofHint: "Username TikTok kamu",
    estMinutes: 2,
    hosts: ["tiktok.com"],
    targetHint: "https://www.tiktok.com/@username",
  },
  tiktok_likes: {
    label: "Suka TikTok",
    platform: "tiktok",
    defaultPricePer1000: 200000,
    taskTitle: "Like video TikTok tujuan",
    taskDescription: "Tonton video tujuan sampai selesai lalu tekan tombol like.",
    proofHint: "Username TikTok kamu",
    estMinutes: 1,
    hosts: ["tiktok.com"],
    targetHint: "https://www.tiktok.com/@username/video/…",
  },
  youtube_subscribers: {
    label: "Subscribe YouTube",
    platform: "youtube",
    defaultPricePer1000: 400000,
    taskTitle: "Subscribe channel YouTube tujuan",
    taskDescription: "Subscribe channel tujuan dan nyalakan lonceng notifikasi.",
    proofHint: "Nama channel YouTube kamu",
    estMinutes: 2,
    hosts: ["youtube.com", "youtu.be"],
    targetHint: "https://www.youtube.com/@channel",
  },
  youtube_likes: {
    label: "Suka YouTube",
    platform: "youtube",
    defaultPricePer1000: 200000,
    taskTitle: "Like video YouTube tujuan",
    taskDescription: "Tonton video tujuan minimal 1 menit lalu tekan like.",
    proofHint: "Nama channel YouTube kamu",
    estMinutes: 2,
    hosts: ["youtube.com", "youtu.be"],
    targetHint: "https://www.youtube.com/watch?v=…",
  },
  telegram_members: {
    label: "Anggota Telegram",
    platform: "telegram",
    defaultPricePer1000: 300000,
    taskTitle: "Join grup/channel Telegram tujuan",
    taskDescription:
      "Bergabung ke grup/channel Telegram tujuan dan tetap menjadi anggota minimal 7 hari.",
    proofHint: "Username Telegram kamu",
    estMinutes: 2,
    hosts: ["t.me", "telegram.me", "telegram.org"],
    targetHint: "https://t.me/namagrup",
  },
};

async function getServicePrices(db: Db): Promise<Record<ServiceKey, number>> {
  const rows = await db.select().from(schema.campaignServices);
  const prices = {} as Record<ServiceKey, number>;
  for (const key of SERVICE_KEYS) {
    const row = rows.find((r) => r.serviceKey === key);
    prices[key] = row?.pricePer1000 ?? SERVICES[key].defaultPricePer1000;
  }
  return prices;
}

// Seeds the manual-order service catalog exactly once. Prices inherit any
// admin override from the legacy campaign_services table. The website
// traffic service is not part of the manual catalog (Instagram, TikTok,
// YouTube, Telegram only); legacy website campaigns still finish normally.
async function ensureServices(db: Db) {
  const settings = await getSettingsRow(db);
  if (settings?.servicesSeeded === 1) return;
  const existing = await db.select().from(schema.services).limit(1);
  if (existing.length === 0) {
    const prices = await getServicePrices(db);
    const now = Date.now();
    let sortOrder = 0;
    for (const key of SERVICE_KEYS) {
      const svc = SERVICES[key];
      if (svc.platform === "website") continue;
      sortOrder += 1;
      try {
        await db.insert(schema.services).values({
          slug: key,
          platform: svc.platform,
          name: svc.label,
          description: `${svc.label} untuk tautan target kamu. Pesanan diproses manual oleh admin setelah pembayaran terverifikasi.`,
          pricePer1000: prices[key],
          minQuantity: 10,
          maxQuantity: MAX_ORDER_QUANTITY,
          targetHint: svc.targetHint,
          active: 1,
          sortOrder,
          fulfillmentType: "manual",
          providerId: null,
          providerServiceId: null,
          providerPricePer1000: null,
          createdAt: now,
          updatedAt: now,
        });
      } catch {
        /* a concurrent first load already seeded this service */
      }
    }
  }
  if (settings) {
    await db
      .update(schema.settings)
      .set({ servicesSeeded: 1 })
      .where(eq(schema.settings.id, 1));
  } else {
    try {
      await db.insert(schema.settings).values({
        id: 1,
        minWithdraw: DEFAULT_MIN_WITHDRAW,
        servicesSeeded: 1,
      });
    } catch {
      /* settings row created concurrently */
    }
  }
}

const serviceOut = z.object({
  id: z.number(),
  slug: z.string(),
  platform: z.string(),
  name: z.string(),
  description: z.string(),
  pricePer1000: z.number(),
  minQuantity: z.number(),
  maxQuantity: z.number(),
  targetHint: z.string(),
  active: z.number(),
});

function toServiceOut(svc: typeof schema.services.$inferSelect) {
  return {
    id: svc.id,
    slug: svc.slug,
    platform: svc.platform,
    name: svc.name,
    description: svc.description,
    pricePer1000: svc.pricePer1000,
    minQuantity: svc.minQuantity,
    maxQuantity: Math.min(svc.maxQuantity, MAX_ORDER_QUANTITY),
    targetHint: svc.targetHint,
    active: svc.active,
  };
}

// Allowed target hosts per platform, so a buyer cannot order Instagram
// followers for a TikTok link by mistake.
const PLATFORM_HOSTS: Record<string, string[]> = {
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  telegram: ["t.me", "telegram.me", "telegram.org"],
};

const PLATFORM_LABELS: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  telegram: "Telegram",
  website: "Situs Web",
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  awaiting_payment: "Menunggu Pembayaran",
  awaiting_verification: "Menunggu Verifikasi",
  payment_success: "Pembayaran Berhasil",
  processing: "Sedang Diproses",
  completed: "Selesai",
  failed: "Gagal",
  refunded: "Refund",
};

// Admin payment accounts (manual transfer destinations). A method is only
// offered to buyers when admin activated it and filled name + number
// (plus bank name for bank); the exact account shown is snapshotted onto
// each order/top-up so later edits never rewrite payment history. QRIS is
// the fifth method: buyers scan a QR code whose amount is pre-filled.
// Its accountNumber column stores the optional QRIS payload string used
// to build that dynamic-amount QR in the client (empty = bundled
// ULTRAMANSHOP payload); it is never shown as a number.
// Until admin saves a QRIS row it defaults to the owner's own QRIS
// (ULTRAMANSHOP, bundled image in the client) and is active; saving a row
// lets admin deactivate it, rename the owner, or replace the image.
const PAYMENT_METHOD_KEYS = ["dana", "gopay", "ovo", "bank", "qris"] as const;
type PaymentMethodKey = (typeof PAYMENT_METHOD_KEYS)[number];

const PAYMENT_METHOD_LABELS: Record<PaymentMethodKey, string> = {
  dana: "DANA",
  gopay: "GoPay",
  ovo: "OVO",
  bank: "Transfer bank",
  qris: "QRIS",
};

// Owner name printed on the bundled default QRIS image.
const DEFAULT_QRIS_ACCOUNT_NAME = "ULTRAMANSHOP";
// qrImage value meaning "the bundled default QRIS image" (a data URL means
// admin uploaded a replacement image; "" means not QRIS / no snapshot).
const QR_IMAGE_DEFAULT = "default";
const QR_IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const paymentMethodOut = z.object({
  method: z.string(),
  label: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  bankName: z.string(),
  qrImage: z.string(),
  active: z.boolean(),
});

type PaymentMethodInfo = z.infer<typeof paymentMethodOut>;

function paymentMethodUsable(info: PaymentMethodInfo): boolean {
  if (!info.active || info.accountName.trim().length === 0) return false;
  // QRIS is paid by scanning the QR code, so it needs no account number
  // (its accountNumber column optionally holds the QRIS payload).
  if (info.method === "qris") return true;
  return (
    info.accountNumber.trim().length > 0 &&
    (info.method !== "bank" || info.bankName.trim().length > 0)
  );
}

async function loadPaymentMethods(db: Db): Promise<PaymentMethodInfo[]> {
  const rows = await db.select().from(schema.paymentMethods);
  const byMethod = new Map(rows.map((r) => [r.method, r]));
  return PAYMENT_METHOD_KEYS.map((method) => {
    const row = byMethod.get(method);
    if (method === "qris") {
      // No saved row yet: the owner's QRIS is already filled in and active.
      if (!row) {
        return {
          method,
          label: PAYMENT_METHOD_LABELS[method],
          accountName: DEFAULT_QRIS_ACCOUNT_NAME,
          accountNumber: "",
          bankName: "",
          qrImage: QR_IMAGE_DEFAULT,
          active: true,
        };
      }
      return {
        method,
        label: PAYMENT_METHOD_LABELS[method],
        accountName: row.accountName,
        // QRIS payload for dynamic amounts (see client/src/qris.ts).
        accountNumber: row.accountNumber ?? "",
        bankName: "",
        qrImage: row.qrImage || QR_IMAGE_DEFAULT,
        active: row.active === 1,
      };
    }
    return {
      method,
      label: PAYMENT_METHOD_LABELS[method],
      accountName: row?.accountName ?? "",
      accountNumber: row?.accountNumber ?? "",
      bankName: method === "bank" ? (row?.bankName ?? "") : "",
      qrImage: "",
      active: row?.active === 1,
    };
  });
}

async function usablePaymentMethod(
  db: Db,
  method: PaymentMethodKey,
): Promise<PaymentMethodInfo | null> {
  const all = await loadPaymentMethods(db);
  const info = all.find((m) => m.method === method);
  return info && paymentMethodUsable(info) ? info : null;
}

function paymentDestinationText(info: {
  method: string;
  accountName: string;
  accountNumber: string;
  bankName: string;
}): string {
  const label =
    PAYMENT_METHOD_LABELS[info.method as PaymentMethodKey] ?? info.method.toUpperCase();
  if (info.method === "qris") return `${label} a.n. ${info.accountName}`;
  const bank = info.method === "bank" && info.bankName ? ` ${info.bankName}` : "";
  return `${label}${bank} ${info.accountNumber} a.n. ${info.accountName}`;
}

// Server-side mirror of the client's QRIS payload check
// (client/src/qris.ts): EMVCo TLV structure, IDR currency, merchant
// account + name present, CRC16-CCITT (tag 63) verifies. Admin may only
// store a payload that passes, so buyers never get a broken dynamic QR.
function isValidQrisPayload(payload: string): boolean {
  const clean = payload.trim();
  if (clean.length < 50 || clean.length > 600) return false;
  const fields = new Map<string, string>();
  let i = 0;
  while (i < clean.length) {
    if (i + 4 > clean.length) return false;
    const tag = clean.slice(i, i + 2);
    const lengthText = clean.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) return false;
    const length = Number(lengthText);
    const value = clean.slice(i + 4, i + 4 + length);
    if (value.length !== length) return false;
    fields.set(tag, value);
    i += 4 + length;
  }
  if (fields.get("00") !== "01") return false;
  const initiation = fields.get("01");
  if (initiation !== "11" && initiation !== "12") return false;
  if (fields.get("53") !== "360" || !fields.get("59")) return false;
  const hasMerchantAccount = [...fields.keys()].some((tag) => {
    const n = Number(tag);
    return n >= 26 && n <= 51;
  });
  if (!hasMerchantAccount) return false;
  const crc = fields.get("63");
  if (!crc || crc.length !== 4 || !clean.endsWith(crc)) return false;
  let value = 0xffff;
  const body = clean.slice(0, -4);
  for (let j = 0; j < body.length; j++) {
    value ^= body.charCodeAt(j) << 8;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 0x8000 ? ((value << 1) ^ 0x1021) & 0xffff : (value << 1) & 0xffff;
    }
  }
  return value.toString(16).toUpperCase().padStart(4, "0") === crc.toUpperCase();
}

const orderOut = z.object({
  id: z.number(),
  orderCode: z.string(),
  serviceId: z.number().nullable(),
  serviceName: z.string(),
  platform: z.string(),
  targetUrl: z.string(),
  quantity: z.number(),
  pricePer1000: z.number(),
  totalPrice: z.number(),
  status: z.string(),
  paymentMethod: z.string().nullable(),
  paymentAccountName: z.string(),
  paymentAccountNumber: z.string(),
  paymentBankName: z.string(),
  paymentQrImage: z.string(),
  paymentProof: z.string(),
  paymentSubmittedAt: z.number().nullable(),
  paymentVerifiedAt: z.number().nullable(),
  adminNote: z.string(),
  refundAmount: z.number(),
  refundMethod: z.string().nullable(),
  refundNote: z.string(),
  refundedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  completedAt: z.number().nullable(),
  // Worker assignment progress (admin assigned this paid order as a task):
  // assignedTaskId null = not assigned yet.
  assignedTaskId: z.number().nullable(),
  assignedReward: z.number(),
  progressApproved: z.number(),
  progressSubmitted: z.number(),
  progressReserved: z.number(),
  history: z.array(
    z.object({
      fromStatus: z.string().nullable(),
      toStatus: z.string(),
      note: z.string(),
      createdAt: z.number(),
    }),
  ),
});

type OrderRow = typeof schema.orders.$inferSelect;
type OrderHistoryRow = typeof schema.orderStatusHistory.$inferSelect;

interface OrderProgress {
  assignedTaskId: number | null;
  assignedReward: number;
  progressApproved: number;
  progressSubmitted: number;
  progressReserved: number;
}

const EMPTY_ORDER_PROGRESS: OrderProgress = {
  assignedTaskId: null,
  assignedReward: 0,
  progressApproved: 0,
  progressSubmitted: 0,
  progressReserved: 0,
};

function toOrderOut(
  order: OrderRow,
  history: OrderHistoryRow[],
  progress: OrderProgress = EMPTY_ORDER_PROGRESS,
) {
  return {
    id: order.id,
    orderCode: order.orderCode,
    serviceId: order.serviceId,
    serviceName: order.serviceName,
    platform: order.platform,
    targetUrl: order.targetUrl,
    quantity: order.quantity,
    pricePer1000: order.pricePer1000,
    totalPrice: order.totalPrice,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentAccountName: order.paymentAccountName,
    paymentAccountNumber: order.paymentAccountNumber,
    paymentBankName: order.paymentBankName,
    paymentQrImage: order.paymentQrImage,
    paymentProof: order.paymentProof,
    paymentSubmittedAt: order.paymentSubmittedAt,
    paymentVerifiedAt: order.paymentVerifiedAt,
    adminNote: order.adminNote,
    refundAmount: order.refundAmount,
    refundMethod: order.refundMethod,
    refundNote: order.refundNote,
    refundedAt: order.refundedAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    completedAt: order.completedAt,
    assignedTaskId: progress.assignedTaskId,
    assignedReward: progress.assignedReward,
    progressApproved: progress.progressApproved,
    progressSubmitted: progress.progressSubmitted,
    progressReserved: progress.progressReserved,
    history: history
      .filter((h) => h.orderId === order.id)
      .map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        note: h.note,
        createdAt: h.createdAt,
      })),
  };
}

async function recordOrderHistory(
  db: Db,
  orderId: number,
  fromStatus: string | null,
  toStatus: string,
  actorUserId: number | null,
  note = "",
) {
  await db.insert(schema.orderStatusHistory).values({
    orderId,
    fromStatus,
    toStatus,
    actorUserId,
    note,
    createdAt: Date.now(),
  });
}

function orderTotalPrice(pricePer1000: number, quantity: number): number {
  return Math.ceil((pricePer1000 * quantity) / 1000);
}

const campaignOut = z.object({
  id: z.number(),
  serviceKey: z.string(),
  serviceLabel: z.string(),
  platform: z.string(),
  targetUrl: z.string(),
  quantity: z.number(),
  fulfilled: z.number(),
  pricePer1000: z.number(),
  unitPrice: z.number(),
  rewardPerUnit: z.number(),
  totalCost: z.number(),
  refundedAmount: z.number(),
  status: z.string(),
  createdAt: z.number(),
  finishedAt: z.number().nullable(),
});

function toCampaignOut(c: typeof schema.campaigns.$inferSelect) {
  return {
    id: c.id,
    serviceKey: c.serviceKey,
    serviceLabel: SERVICES[c.serviceKey as ServiceKey]?.label ?? c.serviceKey,
    platform: c.platform,
    targetUrl: c.targetUrl,
    quantity: c.quantity,
    fulfilled: c.fulfilled,
    pricePer1000: c.pricePer1000,
    unitPrice: c.unitPrice,
    rewardPerUnit: c.rewardPerUnit,
    totalCost: c.totalCost,
    refundedAmount: c.refundedAmount,
    status: c.status,
    createdAt: c.createdAt,
    finishedAt: c.finishedAt,
  };
}

const topupOut = z.object({
  id: z.number(),
  amount: z.number(),
  method: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  bankName: z.string(),
  qrImage: z.string(),
  proof: z.string(),
  status: z.string(),
  createdAt: z.number(),
  reviewedAt: z.number().nullable(),
});

function toTopupOut(t: typeof schema.advertiserTopups.$inferSelect) {
  return {
    id: t.id,
    amount: t.amount,
    method: t.method,
    accountName: t.accountName,
    accountNumber: t.accountNumber,
    bankName: t.bankName,
    qrImage: t.qrImage,
    proof: t.proof,
    status: t.status,
    createdAt: t.createdAt,
    reviewedAt: t.reviewedAt,
  };
}

const advertiserTxOut = z.object({
  id: z.number(),
  type: z.string(),
  amount: z.number(),
  description: z.string(),
  campaignId: z.number().nullable(),
  orderId: z.number().nullable(),
  createdAt: z.number(),
});

async function creditAdvertiser(
  db: Db,
  userId: number,
  amount: number,
  type: "top_up" | "campaign_refund" | "order_refund",
  description: string,
  campaignId: number | null,
  orderId: number | null = null,
) {
  await db
    .update(schema.users)
    .set({ advertiserBalance: sql`${schema.users.advertiserBalance} + ${amount}` })
    .where(eq(schema.users.id, userId));
  await db.insert(schema.advertiserTransactions).values({
    userId,
    type,
    amount,
    description,
    campaignId,
    orderId,
    createdAt: Date.now(),
  });
}

const userOut = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  status: z.string(),
  emailVerified: z.boolean(),
  referralCode: z.string(),
  balance: z.number(),
  advertiserBalance: z.number(),
  totalEarned: z.number(),
  xp: z.number(),
  createdAt: z.number(),
});

function toUserOut(u: typeof schema.users.$inferSelect) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.status,
    emailVerified: emailVerified(u),
    referralCode: u.referralCode,
    balance: u.balance,
    advertiserBalance: u.advertiserBalance,
    totalEarned: u.totalEarned,
    xp: u.xp,
    createdAt: u.createdAt,
  };
}

const taskOut = z.object({
  id: z.number(),
  platform: z.string(),
  title: z.string(),
  description: z.string(),
  reward: z.number(),
  estMinutes: z.number(),
  targetUrl: z.string(),
  proofHint: z.string(),
  active: z.number(),
  popular: z.number(),
  campaignId: z.number().nullable(),
  orderId: z.number().nullable(),
  // Admin-set quota (0 = unlimited) and remaining slots (null = no quota).
  quota: z.number(),
  quotaLeft: z.number().nullable(),
  createdAt: z.number(),
});

function toTaskOut(t: typeof schema.tasks.$inferSelect, quotaLeft: number | null = null) {
  return {
    id: t.id,
    platform: t.platform,
    title: t.title,
    description: t.description,
    reward: t.reward,
    estMinutes: t.estMinutes,
    targetUrl: t.targetUrl,
    proofHint: t.proofHint,
    active: t.active,
    popular: t.popular,
    campaignId: t.campaignId,
    orderId: t.orderId,
    quota: t.quota,
    quotaLeft,
    createdAt: t.createdAt,
  };
}

// Submissions consuming an admin-set quota slot: Pending ("submitted")
// plus Approved. Rejected submissions free their slot; merely starting a
// task (in_progress) does not consume one until proof is submitted.
async function quotaUsed(db: Db, taskId: number): Promise<number> {
  const rows = await db
    .select()
    .from(schema.completions)
    .where(
      and(
        eq(schema.completions.taskId, taskId),
        inArray(schema.completions.status, ["submitted", "approved"]),
      ),
    );
  return rows.length;
}

const QUOTA_FULL_MESSAGE =
  "Kuota tugas ini sudah penuh. Coba tugas lain, atau tunggu bila ada bukti yang ditolak admin.";

// Support tickets (Dukungan): a logged-in user opens a ticket with a title,
// category, and opening message, then converses with admin in the ticket
// thread. Status flow: open (Terbuka, waiting for admin) -> answered
// (Dijawab, admin replied) -> open again when the user replies -> closed
// (Ditutup, by admin; no further replies). Guests can still send the
// one-way form (e.g. password-reset requests) without an account.
const TICKET_CATEGORIES = [
  "akun",
  "tugas",
  "saldo",
  "pengiklan",
  "pembayaran",
  "lainnya",
] as const;

const ticketMessageOut = z.object({
  id: z.number(),
  senderRole: z.string(),
  senderName: z.string(),
  body: z.string(),
  createdAt: z.number(),
});

const ticketOut = z.object({
  id: z.number(),
  userId: z.number().nullable(),
  name: z.string(),
  email: z.string(),
  category: z.string(),
  subject: z.string(),
  message: z.string(),
  status: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  messages: z.array(ticketMessageOut),
});

type TicketRow = typeof schema.tickets.$inferSelect;
type TicketMessageRow = typeof schema.ticketMessages.$inferSelect;

function toTicketOut(ticket: TicketRow, replies: TicketMessageRow[]) {
  const thread = replies
    .filter((m) => m.ticketId === ticket.id)
    .sort((a, b) => a.id - b.id);
  const lastActivity = thread.reduce(
    (latest, m) => Math.max(latest, m.createdAt),
    Math.max(ticket.createdAt, ticket.updatedAt),
  );
  return {
    id: ticket.id,
    userId: ticket.userId,
    name: ticket.name,
    email: ticket.email,
    category: ticket.category,
    subject: ticket.subject,
    message: ticket.message,
    status: ticket.status,
    createdAt: ticket.createdAt,
    updatedAt: lastActivity,
    // The opening message is always the first bubble, so tickets created
    // before threaded replies existed still show their full conversation.
    messages: [
      {
        id: 0,
        senderRole: "user",
        senderName: ticket.name,
        body: ticket.message,
        createdAt: ticket.createdAt,
      },
      ...thread.map((m) => ({
        id: m.id,
        senderRole: m.senderRole,
        senderName: m.senderName,
        body: m.body,
        createdAt: m.createdAt,
      })),
    ],
  };
}

const resultOut = z.object({
  success: z.boolean(),
  message: z.string(),
  token: z.string(),
  user: userOut.nullable(),
});

function fail(message: string) {
  return { success: false, message, token: "", user: null };
}
function ok(message: string, token = "", user: z.infer<typeof userOut> | null = null) {
  return { success: true, message, token, user };
}

const STARTER_TASKS: Array<{
  platform: "instagram" | "tiktok" | "youtube" | "telegram";
  title: string;
  description: string;
  reward: number;
  estMinutes: number;
  proofHint: string;
  popular: number;
}> = [
  {
    platform: "instagram",
    title: "Follow akun Instagram mitra",
    description: "Buka tautan tugas, follow akun Instagram tujuan, dan jangan unfollow minimal 7 hari.",
    reward: 750,
    estMinutes: 2,
    proofHint: "Username Instagram kamu",
    popular: 1,
  },
  {
    platform: "instagram",
    title: "Like & simpan postingan Instagram",
    description: "Like postingan tujuan lalu simpan ke koleksi kamu.",
    reward: 500,
    estMinutes: 1,
    proofHint: "Username Instagram kamu",
    popular: 0,
  },
  {
    platform: "instagram",
    title: "Komentar positif di postingan Instagram",
    description: "Tulis komentar yang relevan dan sopan, minimal 4 kata, bukan spam.",
    reward: 600,
    estMinutes: 2,
    proofHint: "Username + isi komentar kamu",
    popular: 0,
  },
  {
    platform: "tiktok",
    title: "Like video TikTok",
    description: "Tonton video tujuan sampai selesai lalu tekan tombol like.",
    reward: 500,
    estMinutes: 1,
    proofHint: "Username TikTok kamu",
    popular: 1,
  },
  {
    platform: "tiktok",
    title: "Follow akun TikTok mitra",
    description: "Follow akun TikTok tujuan dan pertahankan minimal 7 hari.",
    reward: 750,
    estMinutes: 2,
    proofHint: "Username TikTok kamu",
    popular: 0,
  },
  {
    platform: "tiktok",
    title: "Tonton & komentar video TikTok",
    description: "Tonton video sampai habis, lalu beri komentar yang nyambung dengan isi video.",
    reward: 800,
    estMinutes: 3,
    proofHint: "Username + isi komentar kamu",
    popular: 0,
  },
  {
    platform: "youtube",
    title: "Subscribe channel YouTube",
    description: "Subscribe channel tujuan dan nyalakan lonceng notifikasi.",
    reward: 1000,
    estMinutes: 2,
    proofHint: "Nama channel YouTube kamu",
    popular: 1,
  },
  {
    platform: "youtube",
    title: "Like video YouTube",
    description: "Tonton video tujuan minimal 1 menit lalu tekan like.",
    reward: 500,
    estMinutes: 2,
    proofHint: "Nama channel YouTube kamu",
    popular: 0,
  },
  {
    platform: "youtube",
    title: "Tonton 3 menit & komentar di YouTube",
    description: "Tonton video minimal 3 menit, lalu tulis komentar yang relevan.",
    reward: 1200,
    estMinutes: 4,
    proofHint: "Nama channel + isi komentar kamu",
    popular: 0,
  },
  {
    platform: "telegram",
    title: "Join grup Telegram",
    description: "Bergabung ke grup Telegram tujuan dan tetap menjadi anggota minimal 7 hari.",
    reward: 800,
    estMinutes: 2,
    proofHint: "Username Telegram kamu",
    popular: 1,
  },
  {
    platform: "telegram",
    title: "Join channel Telegram",
    description: "Bergabung ke channel Telegram tujuan dan aktifkan notifikasinya.",
    reward: 800,
    estMinutes: 2,
    proofHint: "Username Telegram kamu",
    popular: 0,
  },
  {
    platform: "telegram",
    title: "Beri reaksi di channel Telegram",
    description: "Beri reaksi pada pesan terbaru di channel tujuan.",
    reward: 400,
    estMinutes: 1,
    proofHint: "Username Telegram kamu",
    popular: 0,
  },
];

export const Actions = {
  initializeCatalog: defineAction({
    description:
      "Seeds the starter task catalog and manual-order services once, only when they do not exist yet.",
    request: z.object({}),
    response: z.object({ seeded: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await ensureServices(db);
      const existing = await db.select().from(schema.tasks).limit(1);
      if (existing.length > 0) return { seeded: 0 };
      const now = Date.now();
      for (const t of STARTER_TASKS) {
        await db.insert(schema.tasks).values({
          platform: t.platform,
          title: t.title,
          description: t.description,
          reward: t.reward,
          estMinutes: t.estMinutes,
          targetUrl: "",
          proofHint: t.proofHint,
          active: 1,
          popular: t.popular,
          createdAt: now,
        });
      }
      ctx.invalidateQueries();
      return { seeded: STARTER_TASKS.length };
    },
  }),

  getState: defineAction({
    description:
      "Returns the task catalog and, when a session token is given, the signed-in user's dashboard data.",
    request: z.object({ token: z.string().max(200).default("") }),
    response: z.object({
      settings: z.object({
        minWithdraw: z.number(),
        referralBonus: z.number(),
        publicBaseUrl: z.string(),
        supportEmail: z.string(),
        supportTelegramUrl: z.string(),
        topupInstructions: z.string(),
      }),
      // Admin sees all five methods (to edit them); buyers only see the
      // active, complete ones they can actually pay to.
      paymentMethods: z.array(paymentMethodOut),
      services: z.array(serviceOut),
      tasks: z.array(taskOut),
      user: userOut.nullable(),
      // The signed-in worker's linked-account submissions (newest first),
      // including the profile screenshot they uploaded.
      linkedAccounts: z.array(linkedAccountOut),
      completions: z.array(
        z.object({
          id: z.number(),
          taskId: z.number(),
          taskTitle: z.string(),
          platform: z.string(),
          status: z.string(),
          proof: z.string(),
          linkedUsername: z.string(),
          reviewNote: z.string(),
          reward: z.number(),
          createdAt: z.number(),
          submittedAt: z.number().nullable(),
          reviewedAt: z.number().nullable(),
        }),
      ),
      transactions: z.array(
        z.object({
          id: z.number(),
          type: z.string(),
          amount: z.number(),
          description: z.string(),
          status: z.string(),
          createdAt: z.number(),
        }),
      ),
      withdrawals: z.array(
        z.object({
          id: z.number(),
          amount: z.number(),
          method: z.string(),
          accountName: z.string(),
          accountNumber: z.string(),
          status: z.string(),
          // Admin transfer proof (screenshot data URL, link, or reference)
          // once Completed; "" before that / on older withdrawals.
          transferProof: z.string(),
          createdAt: z.number(),
          reviewedAt: z.number().nullable(),
        }),
      ),
      notifications: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          body: z.string(),
          isRead: z.number(),
          createdAt: z.number(),
        }),
      ),
      referrals: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          createdAt: z.number(),
          bonusPaid: z.boolean(),
        }),
      ),
      tickets: z.array(ticketOut),
      campaigns: z.array(campaignOut),
      orders: z.array(orderOut),
      topups: z.array(topupOut),
      advertiserTransactions: z.array(advertiserTxOut),
      admin: z
        .object({
          totalUsers: z.number(),
          totalTasks: z.number(),
          activeTasks: z.number(),
          pendingRewardTotal: z.number(),
          totalPaidOut: z.number(),
          totalUserBalance: z.number(),
          users: z.array(
            z.object({
              id: z.number(),
              name: z.string(),
              email: z.string(),
              role: z.string(),
              status: z.string(),
              emailVerified: z.boolean(),
              balance: z.number(),
              advertiserBalance: z.number(),
              totalEarned: z.number(),
              xp: z.number(),
              referralCode: z.string(),
              approvedTasks: z.number(),
              createdAt: z.number(),
            }),
          ),
          recentTransactions: z.array(
            z.object({
              id: z.number(),
              userName: z.string(),
              userEmail: z.string(),
              type: z.string(),
              amount: z.number(),
              description: z.string(),
              status: z.string(),
              createdAt: z.number(),
            }),
          ),
          allTasks: z.array(taskOut),
          submissions: z.array(
            z.object({
              id: z.number(),
              userId: z.number(),
              userName: z.string(),
              userEmail: z.string(),
              taskTitle: z.string(),
              platform: z.string(),
              proof: z.string(),
              // Approved linked account the worker had to use for this
              // task ("" only for proofs submitted before linking existed).
              linkedUsername: z.string(),
              reward: z.number(),
              submittedAt: z.number().nullable(),
            }),
          ),
          // Linked-account submissions waiting for admin verification,
          // with the profile screenshot proof.
          linkedAccountRequests: z.array(
            linkedAccountOut.extend({
              userName: z.string(),
              userEmail: z.string(),
            }),
          ),
          pendingWithdrawals: z.array(
            z.object({
              id: z.number(),
              userName: z.string(),
              userEmail: z.string(),
              amount: z.number(),
              method: z.string(),
              accountName: z.string(),
              accountNumber: z.string(),
              status: z.string(),
              transferProof: z.string(),
              createdAt: z.number(),
            }),
          ),
          // Counts of everything waiting for admin review, shown as
          // badges on the admin Dashboard and Panel Admin.
          alerts: z.object({
            total: z.number(),
            taskProofs: z.number(),
            withdrawals: z.number(),
            topups: z.number(),
            orderPayments: z.number(),
            ordersReadyToAssign: z.number(),
            tickets: z.number(),
            linkedAccounts: z.number(),
            unverifiedUsers: z.number(),
          }),
          tickets: z.array(ticketOut),
          campaigns: z.array(
            campaignOut.extend({ userName: z.string(), userEmail: z.string() }),
          ),
          orders: z.array(
            orderOut.extend({ userName: z.string(), userEmail: z.string() }),
          ),
          allServices: z.array(serviceOut),
          orderStats: z.object({
            totalOrders: z.number(),
            awaitingPayment: z.number(),
            awaitingVerification: z.number(),
            processing: z.number(),
            completed: z.number(),
            paidValue: z.number(),
            totalRefunded: z.number(),
          }),
          pendingTopups: z.array(
            topupOut.extend({ userName: z.string(), userEmail: z.string() }),
          ),
          campaignStats: z.object({
            totalCampaigns: z.number(),
            activeCampaigns: z.number(),
            totalOrdered: z.number(),
            totalFulfilled: z.number(),
            totalSpent: z.number(),
            totalRefunded: z.number(),
            pendingTopupTotal: z.number(),
            totalAdvertiserBalance: z.number(),
          }),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureServices(db);
      const allServices = await db
        .select()
        .from(schema.services)
        .orderBy(schema.services.sortOrder, schema.services.id);
      const allOrders = await db
        .select()
        .from(schema.orders)
        .orderBy(desc(schema.orders.id));
      const allOrderHistory = await db
        .select()
        .from(schema.orderStatusHistory)
        .orderBy(schema.orderStatusHistory.id);
      const allTasks = await db.select().from(schema.tasks).orderBy(desc(schema.tasks.popular), desc(schema.tasks.reward));
      const allCampaigns = await db
        .select()
        .from(schema.campaigns)
        .orderBy(desc(schema.campaigns.id));
      const campaignById = new Map(allCampaigns.map((c) => [c.id, c]));
      const orderById = new Map(allOrders.map((o) => [o.id, o]));
      const allCompletionsForQuota = await db.select().from(schema.completions);
      const quotaLeftFor = (t: typeof schema.tasks.$inferSelect): number | null => {
        if (t.campaignId || t.orderId) {
          // Campaign/order tasks: quota is the ordered quantity and a
          // started (in-progress) unit already reserves its slot.
          const quantity = t.campaignId
            ? campaignById.get(t.campaignId)?.quantity
            : orderById.get(t.orderId as number)?.quantity;
          if (quantity === undefined) return null;
          const reserved = allCompletionsForQuota.filter(
            (c) => c.taskId === t.id && c.status !== "rejected",
          ).length;
          return Math.max(0, quantity - reserved);
        }
        // Admin-set quota: only Pending ("submitted") + Approved
        // submissions consume a slot; rejected ones free theirs again.
        if (t.quota <= 0) return null;
        const used = allCompletionsForQuota.filter(
          (c) =>
            c.taskId === t.id && (c.status === "submitted" || c.status === "approved"),
        ).length;
        return Math.max(0, t.quota - used);
      };
      // Worker-assignment progress per advertiser order.
      const orderProgressFor = (orderId: number): OrderProgress => {
        const task = allTasks.find((t) => t.orderId === orderId);
        if (!task) return EMPTY_ORDER_PROGRESS;
        const rows = allCompletionsForQuota.filter((c) => c.taskId === task.id);
        return {
          assignedTaskId: task.id,
          assignedReward: task.reward,
          progressApproved: rows.filter((c) => c.status === "approved").length,
          progressSubmitted: rows.filter((c) => c.status === "submitted").length,
          progressReserved: rows.filter((c) => c.status !== "rejected").length,
        };
      };
      const user = await authUser(db, args.token);
      // A task only counts as active/available when it is active AND has a
      // target URL filled in; link-less starter tasks are not shown or
      // counted until admin fills the destination. Tasks the signed-in
      // user already started stay visible so they can still submit proof.
      const myTaskIds = new Set(
        user
          ? allCompletionsForQuota
              .filter((c) => c.userId === user.id && c.status !== "rejected")
              .map((c) => c.taskId)
          : [],
      );
      const tasks = allTasks
        .filter(
          (t) =>
            t.active === 1 && (t.targetUrl.trim() !== "" || myTaskIds.has(t.id)),
        )
        .map((t) => toTaskOut(t, quotaLeftFor(t)));
      const services = allServices.filter((svc) => svc.active === 1).map(toServiceOut);
      const settingsRow = await getSettingsRow(db);
      const settings = {
        minWithdraw: Math.max(
          settingsRow?.minWithdraw ?? DEFAULT_MIN_WITHDRAW,
          DEFAULT_MIN_WITHDRAW,
        ),
        referralBonus: REFERRAL_BONUS,
        publicBaseUrl: settingsRow?.publicBaseUrl ?? "",
        supportEmail: settingsRow?.supportEmail ?? "",
        // No settings row yet = fresh install: show the default official
        // link. An existing row's empty string means admin cleared it.
        supportTelegramUrl: settingsRow
          ? settingsRow.supportTelegramUrl
          : DEFAULT_SUPPORT_TELEGRAM_URL,
        topupInstructions: settingsRow?.topupInstructions ?? "",
      };
      const allPaymentMethods = await loadPaymentMethods(db);
      const paymentMethods =
        user?.role === "admin"
          ? allPaymentMethods
          : user
            ? allPaymentMethods.filter(paymentMethodUsable)
            : [];
      if (!user) {
        return {
          settings,
          paymentMethods,
          services,
          tasks,
          user: null,
          linkedAccounts: [],
          completions: [],
          transactions: [],
          withdrawals: [],
          notifications: [],
          referrals: [],
          tickets: [],
          campaigns: [],
          orders: [],
          topups: [],
          advertiserTransactions: [],
          admin: null,
        };
      }
      const myLinkedAccounts = await linkedAccountsForUser(db, user.id);
      const completions = await db
        .select()
        .from(schema.completions)
        .where(eq(schema.completions.userId, user.id))
        .orderBy(desc(schema.completions.id));
      const transactions = await db
        .select()
        .from(schema.transactions)
        .where(eq(schema.transactions.userId, user.id))
        .orderBy(desc(schema.transactions.id))
        .limit(100);
      const withdrawals = await db
        .select()
        .from(schema.withdrawals)
        .where(eq(schema.withdrawals.userId, user.id))
        .orderBy(desc(schema.withdrawals.id));
      const notifications = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, user.id))
        .orderBy(desc(schema.notifications.id))
        .limit(30);
      const referralRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.referredBy, user.id))
        .orderBy(desc(schema.users.id));
      const ticketRows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.userId, user.id))
        .orderBy(desc(schema.tickets.updatedAt), desc(schema.tickets.id));
      const ticketReplies = ticketRows.length
        ? await db
            .select()
            .from(schema.ticketMessages)
            .where(
              inArray(
                schema.ticketMessages.ticketId,
                ticketRows.map((t) => t.id),
              ),
            )
            .orderBy(schema.ticketMessages.id)
        : [];
      const myCampaigns = allCampaigns.filter((c) => c.userId === user.id);
      const myTopups = await db
        .select()
        .from(schema.advertiserTopups)
        .where(eq(schema.advertiserTopups.userId, user.id))
        .orderBy(desc(schema.advertiserTopups.id));
      const myAdvertiserTx = await db
        .select()
        .from(schema.advertiserTransactions)
        .where(eq(schema.advertiserTransactions.userId, user.id))
        .orderBy(desc(schema.advertiserTransactions.id))
        .limit(100);

      let admin = null;
      if (user.role === "admin") {
        const allUsers = await db.select().from(schema.users);
        const userById = new Map(allUsers.map((u) => [u.id, u]));
        const taskById = new Map(allTasks.map((t) => [t.id, t]));
        const submitted = await db
          .select()
          .from(schema.completions)
          .where(eq(schema.completions.status, "submitted"))
          .orderBy(desc(schema.completions.id));
        const allWithdrawals = await db
          .select()
          .from(schema.withdrawals)
          .orderBy(desc(schema.withdrawals.id));
        const pendingW = allWithdrawals.filter(
          (w) => w.status === "pending" || w.status === "processing",
        );
        const allCompletions = await db.select().from(schema.completions);
        const recentTx = await db
          .select()
          .from(schema.transactions)
          .orderBy(desc(schema.transactions.id))
          .limit(100);
        const allTicketRows = await db
          .select()
          .from(schema.tickets)
          .orderBy(desc(schema.tickets.updatedAt), desc(schema.tickets.id));
        const allTicketReplies = await db
          .select()
          .from(schema.ticketMessages)
          .orderBy(schema.ticketMessages.id);
        const pendingTopupRows = await db
          .select()
          .from(schema.advertiserTopups)
          .where(eq(schema.advertiserTopups.status, "pending"))
          .orderBy(desc(schema.advertiserTopups.id));
        const pendingLinkedRows = await db
          .select()
          .from(schema.linkedAccounts)
          .where(eq(schema.linkedAccounts.status, "pending"))
          .orderBy(desc(schema.linkedAccounts.id));
        admin = {
          totalUsers: allUsers.length,
          totalTasks: allTasks.length,
          activeTasks: allTasks.filter(
            (t) => t.active === 1 && t.targetUrl.trim() !== "",
          ).length,
          pendingRewardTotal: allCompletions
            .filter((c) => c.status === "submitted")
            .reduce((sum, c) => sum + c.reward, 0),
          totalPaidOut: allWithdrawals
            .filter((w) => w.status === "completed")
            .reduce((sum, w) => sum + w.amount, 0),
          totalUserBalance: allUsers.reduce((sum, u) => sum + u.balance, 0),
          users: [...allUsers]
            .sort((a, b) => b.id - a.id)
            .map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
              role: u.role,
              status: u.status,
              emailVerified: emailVerified(u),
              balance: u.balance,
              advertiserBalance: u.advertiserBalance,
              totalEarned: u.totalEarned,
              xp: u.xp,
              referralCode: u.referralCode,
              approvedTasks: allCompletions.filter(
                (c) => c.userId === u.id && c.status === "approved",
              ).length,
              createdAt: u.createdAt,
            })),
          recentTransactions: recentTx.map((t) => ({
            id: t.id,
            userName: userById.get(t.userId)?.name ?? "-",
            userEmail: userById.get(t.userId)?.email ?? "-",
            type: t.type,
            amount: t.amount,
            description: t.description,
            status: t.status,
            createdAt: t.createdAt,
          })),
          allTasks: allTasks.map((t) => toTaskOut(t, quotaLeftFor(t))),
          submissions: submitted.map((c) => ({
            id: c.id,
            userId: c.userId,
            userName: userById.get(c.userId)?.name ?? "-",
            userEmail: userById.get(c.userId)?.email ?? "-",
            taskTitle: taskById.get(c.taskId)?.title ?? "-",
            platform: taskById.get(c.taskId)?.platform ?? "-",
            proof: c.proof,
            linkedUsername: c.linkedUsername,
            reward: c.reward,
            submittedAt: c.submittedAt,
          })),
          linkedAccountRequests: pendingLinkedRows.map((row) => ({
            ...toLinkedAccountOut(row),
            userName: userById.get(row.userId)?.name ?? "-",
            userEmail: userById.get(row.userId)?.email ?? "-",
          })),
          pendingWithdrawals: pendingW.map((w) => ({
            id: w.id,
            userName: userById.get(w.userId)?.name ?? "-",
            userEmail: userById.get(w.userId)?.email ?? "-",
            amount: w.amount,
            method: w.method,
            accountName: w.accountName,
            accountNumber: w.accountNumber,
            status: w.status,
            transferProof: w.transferProof,
            createdAt: w.createdAt,
          })),
          alerts: (() => {
            const counts = {
              taskProofs: submitted.length,
              withdrawals: pendingW.length,
              topups: pendingTopupRows.length,
              orderPayments: allOrders.filter(
                (o) => o.status === "awaiting_verification",
              ).length,
              ordersReadyToAssign: allOrders.filter(
                (o) =>
                  (o.status === "payment_success" || o.status === "processing") &&
                  !allTasks.some((t) => t.orderId === o.id),
              ).length,
              tickets: allTicketRows.filter((t) => t.status === "open").length,
              linkedAccounts: pendingLinkedRows.length,
              unverifiedUsers: allUsers.filter(
                (u) => u.role !== "admin" && u.emailVerified !== 1,
              ).length,
            };
            return {
              ...counts,
              total: Object.values(counts).reduce((sum, n) => sum + n, 0),
            };
          })(),
          tickets: allTicketRows.map((t) => toTicketOut(t, allTicketReplies)),
          campaigns: allCampaigns.map((c) => ({
            ...toCampaignOut(c),
            userName: userById.get(c.userId)?.name ?? "-",
            userEmail: userById.get(c.userId)?.email ?? "-",
          })),
          orders: allOrders.map((o) => ({
            ...toOrderOut(o, allOrderHistory, orderProgressFor(o.id)),
            userName: userById.get(o.userId)?.name ?? "-",
            userEmail: userById.get(o.userId)?.email ?? "-",
          })),
          allServices: allServices.map(toServiceOut),
          orderStats: {
            totalOrders: allOrders.length,
            awaitingPayment: allOrders.filter((o) => o.status === "awaiting_payment").length,
            awaitingVerification: allOrders.filter(
              (o) => o.status === "awaiting_verification",
            ).length,
            processing: allOrders.filter((o) => o.status === "processing").length,
            completed: allOrders.filter((o) => o.status === "completed").length,
            paidValue: allOrders
              .filter((o) => o.paymentVerifiedAt !== null)
              .reduce((sum, o) => sum + o.totalPrice, 0),
            totalRefunded: allOrders.reduce((sum, o) => sum + o.refundAmount, 0),
          },
          pendingTopups: pendingTopupRows.map((t) => ({
            ...toTopupOut(t),
            userName: userById.get(t.userId)?.name ?? "-",
            userEmail: userById.get(t.userId)?.email ?? "-",
          })),
          campaignStats: {
            totalCampaigns: allCampaigns.length,
            activeCampaigns: allCampaigns.filter((c) => c.status === "active").length,
            totalOrdered: allCampaigns.reduce((sum, c) => sum + c.quantity, 0),
            totalFulfilled: allCampaigns.reduce((sum, c) => sum + c.fulfilled, 0),
            totalSpent: allCampaigns.reduce((sum, c) => sum + c.totalCost, 0),
            totalRefunded: allCampaigns.reduce((sum, c) => sum + c.refundedAmount, 0),
            pendingTopupTotal: pendingTopupRows.reduce((sum, t) => sum + t.amount, 0),
            totalAdvertiserBalance: allUsers.reduce((sum, u) => sum + u.advertiserBalance, 0),
          },
        };
      }

      const taskByIdAll = new Map(allTasks.map((t) => [t.id, t]));
      return {
        settings,
        paymentMethods,
        services,
        tasks,
        user: toUserOut(user),
        linkedAccounts: myLinkedAccounts.slice(0, 40).map(toLinkedAccountOut),
        completions: completions.map((c) => ({
          id: c.id,
          taskId: c.taskId,
          taskTitle: taskByIdAll.get(c.taskId)?.title ?? "Tugas",
          platform: taskByIdAll.get(c.taskId)?.platform ?? "instagram",
          status: c.status,
          proof: c.proof,
          linkedUsername: c.linkedUsername,
          reviewNote: c.reviewNote,
          reward: c.reward,
          createdAt: c.createdAt,
          submittedAt: c.submittedAt,
          reviewedAt: c.reviewedAt,
        })),
        transactions: transactions.map((t) => ({
          id: t.id,
          type: t.type,
          amount: t.amount,
          description: t.description,
          status: t.status,
          createdAt: t.createdAt,
        })),
        withdrawals: withdrawals.map((w) => ({
          id: w.id,
          amount: w.amount,
          method: w.method,
          accountName: w.accountName,
          accountNumber: w.accountNumber,
          status: w.status,
          transferProof: w.transferProof,
          createdAt: w.createdAt,
          reviewedAt: w.reviewedAt,
        })),
        notifications: notifications.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          isRead: n.isRead,
          createdAt: n.createdAt,
        })),
        referrals: referralRows.map((r) => ({
          id: r.id,
          name: r.name,
          createdAt: r.createdAt,
          bonusPaid: r.referralBonusPaid === 1,
        })),
        tickets: ticketRows.map((t) => toTicketOut(t, ticketReplies)),
        campaigns: myCampaigns.map(toCampaignOut),
        orders: allOrders
          .filter((o) => o.userId === user.id)
          .map((o) => toOrderOut(o, allOrderHistory, orderProgressFor(o.id))),
        topups: myTopups.map(toTopupOut),
        advertiserTransactions: myAdvertiserTx.map((t) => ({
          id: t.id,
          type: t.type,
          amount: t.amount,
          description: t.description,
          campaignId: t.campaignId,
          orderId: t.orderId,
          createdAt: t.createdAt,
        })),
        admin,
      };
    },
  }),

  register: defineAction({
    description: "Creates a SocialBoost account; the first account becomes admin.",
    request: z.object({
      name: z.string().trim().min(2, "Nama minimal 2 karakter").max(60),
      email: z.string().trim().email("Format email tidak valid").max(120),
      password: z.string().min(8, "Kata sandi minimal 8 karakter").max(100),
      referralCode: z.string().trim().max(30).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (!/[a-zA-Z]/.test(args.password) || !/[0-9]/.test(args.password)) {
        return fail("Kata sandi harus mengandung huruf dan angka.");
      }
      const email = args.email.toLowerCase();
      const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      if (existing.length > 0) return fail("Email sudah terdaftar. Silakan masuk.");
      let referredBy: number | null = null;
      if (args.referralCode) {
        const ref = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.referralCode, args.referralCode.toUpperCase()))
          .limit(1);
        if (!ref[0] || ref[0].status !== "active") return fail("Kode referral tidak ditemukan.");
        referredBy = ref[0].id;
      }
      const all = await db.select().from(schema.users).limit(1);
      const role = all.length === 0 ? "admin" : "user";
      const salt = randomToken().slice(0, 24);
      const passwordHash = await hashPassword(args.password, salt);
      let code = referralCodeFor(args.name);
      for (let i = 0; i < 5; i++) {
        const clash = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.referralCode, code))
          .limit(1);
        if (clash.length === 0) break;
        code = referralCodeFor(args.name);
      }
      let user: typeof schema.users.$inferSelect | undefined;
      try {
        const inserted = await db
          .insert(schema.users)
          .values({
            name: args.name,
            email,
            passwordHash,
            salt,
            role,
            // First account (admin) is verified; everyone else verifies
            // via the Brevo email link, or manually by admin as fallback.
            emailVerified: role === "admin" ? 1 : 0,
            referralCode: code,
            referredBy,
            balance: 0,
            totalEarned: 0,
            xp: 0,
            failedLogins: 0,
            lockedUntil: 0,
            createdAt: Date.now(),
          })
          .returning();
        user = inserted[0];
      } catch {
        // Unique email / referral code raced with another registration.
        return fail("Email sudah terdaftar. Silakan masuk.");
      }
      if (!user) return fail("Pendaftaran gagal, coba lagi.");
      // Automatic verification email via Brevo when configured; false
      // means the manual admin fallback applies (registration unaffected).
      const verificationEmailSent =
        role === "admin" ? false : await sendVerificationEmail(db, user);
      const token = randomToken();
      await db.insert(schema.sessions).values({ token, userId: user.id, createdAt: Date.now() });
      await notify(
        db,
        user.id,
        "Selamat datang di SocialBoost",
        role === "admin"
          ? "Akun admin kamu aktif."
          : verificationEmailSent
            ? "Kami mengirim tautan verifikasi ke email kamu. Klik tautan itu (berlaku 24 jam) agar bisa mengerjakan tugas dan menarik saldo. Cek juga folder spam/promosi."
            : "Email belum terverifikasi. Kamu belum bisa mengerjakan tugas atau menarik saldo sampai admin memverifikasi email kamu. Minta verifikasi lewat halaman Dukungan atau Telegram resmi SocialBoost.",
      );
      if (role !== "admin" && !verificationEmailSent) {
        await notifyAdmins(
          db,
          user.id,
          "Pengguna baru menunggu verifikasi email",
          `${args.name} (${email}) baru mendaftar. Verifikasi emailnya di Panel Admin → Kelola pengguna agar bisa mengerjakan tugas dan menarik saldo.`,
        );
      }
      if (referredBy) {
        await notify(db, referredBy, "Referral baru", `${args.name} bergabung memakai kode referral kamu.`);
      }
      ctx.invalidateQueries();
      return ok(
        role === "admin"
          ? "Akun berhasil dibuat. Selamat datang di SocialBoost!"
          : verificationEmailSent
            ? "Akun berhasil dibuat. Tautan verifikasi sudah dikirim ke email kamu — klik tautan itu agar bisa mengerjakan tugas dan menarik saldo."
            : "Akun berhasil dibuat. Email belum terverifikasi — minta admin memverifikasi email kamu lewat Dukungan/Telegram sebelum mengerjakan tugas atau menarik saldo.",
        token,
        toUserOut(user),
      );
    },
  }),

  verifyEmail: defineAction({
    description:
      "Verifies an email address from the Brevo verification link token.",
    request: z.object({
      token: z.string().trim().min(10).max(200),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const hash = await sha256Hex(args.token);
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.emailVerifyTokenHash, hash))
        .limit(1);
      const user = rows[0];
      if (!user) {
        return fail(
          "Tautan verifikasi tidak valid atau sudah dipakai. Jika email kamu belum terverifikasi, masuk lalu kirim ulang email verifikasi dari dashboard.",
        );
      }
      if (user.emailVerifyExpiresAt < Date.now()) {
        return fail(
          "Tautan verifikasi sudah kedaluwarsa (berlaku 24 jam). Masuk ke akun kamu lalu kirim ulang email verifikasi dari dashboard.",
        );
      }
      await db
        .update(schema.users)
        .set({
          emailVerified: 1,
          emailVerifyTokenHash: "",
          emailVerifyExpiresAt: 0,
        })
        .where(eq(schema.users.id, user.id));
      await notify(
        db,
        user.id,
        "Email terverifikasi",
        "Email kamu sudah terverifikasi. Sekarang kamu bisa mengerjakan tugas dan menarik saldo.",
      );
      ctx.invalidateQueries();
      return ok(
        "Email berhasil diverifikasi! Silakan masuk untuk mulai mengerjakan tugas.",
      );
    },
  }),

  resendVerificationEmail: defineAction({
    description:
      "Resends the Brevo verification email to the signed-in unverified user.",
    request: z.object({
      token: z.string().max(200),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi tidak valid. Silakan masuk lagi.");
      if (emailVerified(user)) {
        return ok("Email kamu sudah terverifikasi.", "", toUserOut(user));
      }
      if (!brevoConfig()) {
        return fail(
          "Verifikasi email otomatis belum aktif. Minta admin memverifikasi email kamu lewat halaman Dukungan atau Telegram resmi SocialBoost.",
        );
      }
      const waitMs =
        user.emailVerifySentAt + EMAIL_VERIFY_RESEND_COOLDOWN_MS - Date.now();
      if (waitMs > 0) {
        return fail(
          `Tunggu ${Math.ceil(waitMs / 1000)} detik lagi sebelum mengirim ulang email verifikasi.`,
        );
      }
      const sent = await sendVerificationEmail(db, user);
      if (!sent) {
        return fail(
          "Email verifikasi gagal dikirim. Coba lagi sebentar, atau minta admin memverifikasi lewat Dukungan/Telegram.",
        );
      }
      ctx.invalidateQueries();
      return ok(
        "Email verifikasi terkirim. Cek kotak masuk (dan folder spam/promosi), lalu klik tautannya.",
        "",
        toUserOut(user),
      );
    },
  }),

  login: defineAction({
    description: "Signs in to SocialBoost with email and password.",
    request: z.object({
      email: z.string().trim().email("Format email tidak valid").max(120),
      password: z.string().min(1, "Kata sandi wajib diisi").max(100),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const email = args.email.toLowerCase();
      const rows = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
      const user = rows[0];
      if (!user) return fail("Email atau kata sandi salah.");
      if (user.lockedUntil > Date.now()) {
        return fail("Akun terkunci sementara karena terlalu banyak percobaan. Coba lagi dalam 15 menit.");
      }
      const verification = await verifyPassword(args.password, user.salt, user.passwordHash);
      if (!verification.ok) {
        const failed = user.failedLogins + 1;
        await db
          .update(schema.users)
          .set({
            failedLogins: failed,
            lockedUntil: failed >= 5 ? Date.now() + 15 * 60 * 1000 : 0,
          })
          .where(eq(schema.users.id, user.id));
        return fail(
          failed >= 5
            ? "Terlalu banyak percobaan gagal. Akun terkunci 15 menit."
            : "Email atau kata sandi salah.",
        );
      }
      // Suspended accounts cannot sign in, even with the correct password;
      // no session is created for them.
      if (user.status === "suspended") {
        return fail("Akun kamu dinonaktifkan admin. Hubungi support untuk bantuan.");
      }
      await db
        .update(schema.users)
        .set({
          failedLogins: 0,
          lockedUntil: 0,
          // Transparently upgrade legacy password hashes to PBKDF2.
          ...(verification.needsUpgrade
            ? { passwordHash: await hashPassword(args.password, user.salt) }
            : {}),
        })
        .where(eq(schema.users.id, user.id));
      const token = randomToken();
      await db.insert(schema.sessions).values({ token, userId: user.id, createdAt: Date.now() });
      ctx.invalidateQueries();
      return ok(`Selamat datang kembali, ${user.name}!`, token, toUserOut(user));
    },
  }),

  logout: defineAction({
    description: "Ends the current SocialBoost session.",
    request: z.object({ token: z.string().max(200) }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sessions).where(eq(schema.sessions.token, args.token));
      ctx.invalidateQueries();
      return ok("Kamu sudah keluar. Sampai jumpa!");
    },
  }),

  submitLinkedAccount: defineAction({
    description:
      "Worker: links their Instagram/TikTok/YouTube/Telegram account with a profile screenshot proof and a confirmation that the account is public (not private); admin must approve it before tasks on that platform can be started.",
    request: z.object({
      token: z.string().max(200),
      platform: z.enum(LINKED_PLATFORMS),
      username: z
        .string()
        .trim()
        .min(1, "Username akun wajib diisi")
        .max(200),
      proofImage: z
        .string()
        .min(100, "Screenshot profil wajib diunggah")
        .max(PROOF_IMAGE_MAX_CHARS, "Screenshot profil terlalu besar. Gunakan gambar yang lebih kecil."),
      // The linked account MUST be public (not private): the worker has to
      // tick "Akun saya publik, bukan privat" before submitting, and the
      // server refuses the submission without that confirmation. Private
      // accounts are rejected by admin during verification.
      publicConfirmed: z.literal(true),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (user.status === "suspended") return fail("Akun kamu dinonaktifkan admin.");
      const label = LINKED_PLATFORM_LABELS[args.platform];
      const username = normalizeLinkedUsername(args.platform, args.username);
      if (!username) {
        return fail(
          args.platform === "youtube"
            ? "Handle YouTube tidak valid. Isi handle channel kamu, contoh @namachannel."
            : `Username ${label} tidak valid. Isi username akun kamu, contoh @username.`,
        );
      }
      if (!PROOF_IMAGE_DATA_URL.test(args.proofImage.trim())) {
        return fail(
          "Bukti harus berupa file gambar screenshot profil (PNG, JPG, atau WebP).",
        );
      }
      const mine = await linkedAccountsForUser(db, user.id);
      const pending = mine.find(
        (r) => r.platform === args.platform && r.status === "pending",
      );
      if (pending) {
        return fail(
          `Penautan akun ${label} kamu (@${pending.username}) masih Menunggu Verifikasi admin. Tunggu hasilnya sebelum mengajukan lagi.`,
        );
      }
      const active = activeLinkedAccount(mine, args.platform);
      if (active && active.username.toLowerCase() === username.toLowerCase()) {
        return fail(
          `Akun ${label} @${active.username} sudah tertaut dan Disetujui.`,
        );
      }
      // One social account can only be linked by one SocialBoost worker,
      // so the same account cannot earn rewards for several people.
      const others = await db
        .select()
        .from(schema.linkedAccounts)
        .where(eq(schema.linkedAccounts.platform, args.platform));
      const taken = others.find(
        (r) =>
          r.userId !== user.id &&
          r.status !== "rejected" &&
          r.username.toLowerCase() === username.toLowerCase(),
      );
      if (taken) {
        return fail(
          `Akun ${label} @${username} sudah ditautkan oleh pengguna lain. Gunakan akun milikmu sendiri.`,
        );
      }
      await db.insert(schema.linkedAccounts).values({
        userId: user.id,
        platform: args.platform,
        username,
        proofImage: args.proofImage.trim(),
        status: "pending",
        adminNote: "",
        createdAt: Date.now(),
        reviewedAt: null,
        reviewedBy: null,
      });
      const admins = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.role, "admin"));
      for (const admin of admins) {
        if (admin.id === user.id) continue;
        await notify(
          db,
          admin.id,
          "Penautan akun menunggu verifikasi",
          `${user.name} menautkan akun ${label} @${username}. Periksa screenshot profilnya dan pastikan akunnya publik (bukan privat) di Panel Admin.`,
        );
      }
      ctx.invalidateQueries();
      return ok(
        `Akun ${label} @${username} terkirim dan berstatus Menunggu Verifikasi. Tugas ${label} bisa dimulai setelah admin menyetujuinya.`,
      );
    },
  }),

  adminReviewLinkedAccount: defineAction({
    description:
      "Admin: approves or rejects a worker's linked-account submission after checking the profile screenshot proof and confirming via the checklist that the account is public (not private); private accounts are rejected.",
    request: z.object({
      token: z.string().max(200),
      linkedAccountId: z.number().int().positive(),
      approve: z.boolean(),
      note: z.string().trim().max(300).default(""),
      // Admin checklist "Akun publik (bukan privat)": approval is refused
      // until admin has checked the account is public, from the profile
      // screenshot and from the account itself.
      publicChecked: z.boolean().default(false),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa memverifikasi penautan akun.");
      }
      if (args.approve && !args.publicChecked) {
        return fail(
          "Centang checklist \"Akun publik (bukan privat)\" dulu — periksa dari screenshot profil dan dari akunnya langsung. Akun privat harus ditolak.",
        );
      }
      const rows = await db
        .select()
        .from(schema.linkedAccounts)
        .where(eq(schema.linkedAccounts.id, args.linkedAccountId))
        .limit(1);
      const row = rows[0];
      if (!row || row.status !== "pending") {
        return fail("Pengajuan penautan akun tidak ditemukan atau sudah ditinjau.");
      }
      // Conditional transition: only the first review wins.
      const transitioned = await db
        .update(schema.linkedAccounts)
        .set({
          status: args.approve ? "approved" : "rejected",
          adminNote: args.note,
          reviewedAt: Date.now(),
          reviewedBy: admin.id,
        })
        .where(
          and(
            eq(schema.linkedAccounts.id, row.id),
            eq(schema.linkedAccounts.status, "pending"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pengajuan ini sudah ditinjau sebelumnya.");
      const label = LINKED_PLATFORM_LABELS[row.platform];
      await notify(
        db,
        row.userId,
        args.approve ? "Akun tertaut disetujui" : "Penautan akun ditolak",
        args.approve
          ? `Akun ${label} @${row.username} sudah Disetujui. Kamu sekarang bisa memulai tugas ${label} dengan akun itu.`
          : `Penautan akun ${label} @${row.username} ditolak admin${args.note ? `: ${args.note}` : ""}.${args.note.startsWith("Akun privat") ? " Tautkan ulang di halaman Akun Tertaut setelah akunmu publik." : " Tautkan ulang dengan screenshot profil yang benar di halaman Akun Tertaut."}`,
      );
      ctx.invalidateQueries();
      return ok(
        args.approve
          ? `Akun ${label} @${row.username} Disetujui. Pekerja bisa memulai tugas ${label}.`
          : `Penautan akun ${label} @${row.username} ditolak.`,
      );
    },
  }),

  startTask: defineAction({
    description: "Starts a task for the signed-in user.",
    request: z.object({ token: z.string().max(200), taskId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (user.status === "suspended") return fail("Akun kamu dinonaktifkan admin.");
      if (!emailVerified(user)) return fail(EMAIL_UNVERIFIED_MESSAGE);
      const taskRows = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.taskId)).limit(1);
      const task = taskRows[0];
      if (!task || task.active !== 1 || task.targetUrl.trim() === "") {
        return fail("Tugas tidak tersedia.");
      }
      // Mandatory linked account: the worker must have an approved linked
      // account for this task's platform before starting.
      const linked = await requireLinkedAccount(db, user.id, task.platform);
      if ("error" in linked) return fail(linked.error);
      if (task.campaignId) {
        const campaignRows = await db
          .select()
          .from(schema.campaigns)
          .where(eq(schema.campaigns.id, task.campaignId))
          .limit(1);
        const campaign = campaignRows[0];
        if (!campaign || campaign.status !== "active") {
          return fail("Kampanye untuk tugas ini sudah tidak aktif.");
        }
        if (campaign.userId === user.id) {
          return fail("Kamu tidak bisa mengerjakan tugas dari kampanyemu sendiri.");
        }
        const taken = await db
          .select()
          .from(schema.completions)
          .where(eq(schema.completions.taskId, task.id));
        const reserved = taken.filter((c) => c.status !== "rejected").length;
        if (reserved >= campaign.quantity) {
          return fail("Kuota kampanye ini sudah penuh. Coba tugas lain.");
        }
      }
      if (task.orderId) {
        // Task created by assigning a paid advertiser order to workers.
        const orderRows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.id, task.orderId))
          .limit(1);
        const order = orderRows[0];
        if (!order || (order.status !== "processing" && order.status !== "payment_success")) {
          return fail("Pesanan untuk tugas ini sudah tidak aktif.");
        }
        if (order.userId === user.id) {
          return fail("Kamu tidak bisa mengerjakan tugas dari pesananmu sendiri.");
        }
        const taken = await db
          .select()
          .from(schema.completions)
          .where(eq(schema.completions.taskId, task.id));
        const reserved = taken.filter((c) => c.status !== "rejected").length;
        if (reserved >= order.quantity) {
          return fail("Kuota pesanan ini sudah penuh. Coba tugas lain.");
        }
      }
      const existing = await db
        .select()
        .from(schema.completions)
        .where(and(eq(schema.completions.userId, user.id), eq(schema.completions.taskId, task.id)));
      const blocking = existing.find((c) => c.status !== "rejected");
      if (blocking) {
        return fail(
          blocking.status === "approved"
            ? "Tugas ini sudah selesai dan reward sudah masuk."
            : blocking.status === "submitted"
              ? "Bukti tugas ini sedang ditinjau admin."
              : "Tugas ini sudah kamu mulai. Kirim buktinya di Tugas Saya.",
        );
      }
      if (task.quota > 0 && (await quotaUsed(db, task.id)) >= task.quota) {
        return fail(QUOTA_FULL_MESSAGE);
      }
      try {
        await db.insert(schema.completions).values({
          userId: user.id,
          taskId: task.id,
          status: "in_progress",
          proof: "",
          reward: task.reward,
          linkedAccountId: linked.account?.id ?? null,
          linkedUsername: linked.account?.username ?? "",
          createdAt: Date.now(),
          submittedAt: null,
          reviewedAt: null,
        });
      } catch {
        return fail("Tugas ini sudah kamu ambil sebelumnya.");
      }
      ctx.invalidateQueries();
      return ok("Tugas dimulai. Selesaikan lalu kirim bukti kamu.");
    },
  }),

  submitTask: defineAction({
    description: "Submits proof for a started task so an admin can review it.",
    request: z.object({
      token: z.string().max(200),
      completionId: z.number().int().positive(),
      proof: z.string().trim().min(3, "Bukti minimal 3 karakter").max(500),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (user.status === "suspended") return fail("Akun kamu dinonaktifkan admin.");
      const rows = await db
        .select()
        .from(schema.completions)
        .where(eq(schema.completions.id, args.completionId))
        .limit(1);
      if (!emailVerified(user)) return fail(EMAIL_UNVERIFIED_MESSAGE);
      const completion = rows[0];
      if (!completion || completion.userId !== user.id) return fail("Tugas tidak ditemukan.");
      if (completion.status !== "in_progress") return fail("Tugas ini sudah dikirim atau selesai.");
      const submitTaskRows = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.id, completion.taskId))
        .limit(1);
      const submitTask = submitTaskRows[0];
      if (!submitTask) return fail("Tugas tidak ditemukan.");
      // The proof must come from the approved linked account for this
      // platform: re-check the link at submission time (covers tasks
      // started before linking existed) and require the proof text to
      // name that account, so admin can match proof to linked account.
      const linked = await requireLinkedAccount(db, user.id, submitTask.platform);
      if ("error" in linked) return fail(linked.error);
      if (linked.account) {
        const proofNorm = args.proof.toLowerCase().replace(/@/g, "");
        if (!proofNorm.includes(linked.account.username.toLowerCase())) {
          return fail(
            `Bukti harus mencantumkan username akun ${LINKED_PLATFORM_LABELS[submitTask.platform as LinkedPlatform]} tertaut kamu (@${linked.account.username}), agar sesuai dengan akun yang sudah disetujui.`,
          );
        }
      }
      if (submitTask.campaignId) {
        const campaignRows = await db
          .select()
          .from(schema.campaigns)
          .where(eq(schema.campaigns.id, submitTask.campaignId))
          .limit(1);
        if (!campaignRows[0] || campaignRows[0].status !== "active") {
          return fail("Kampanye untuk tugas ini sudah tidak aktif, bukti tidak bisa dikirim.");
        }
      }
      if (submitTask.orderId) {
        const orderRows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.id, submitTask.orderId))
          .limit(1);
        const order = orderRows[0];
        if (!order || (order.status !== "processing" && order.status !== "payment_success")) {
          return fail("Pesanan untuk tugas ini sudah tidak aktif, bukti tidak bisa dikirim.");
        }
      }
      // Conditional transition: a user can only move their own in-progress
      // task to "submitted" (Pending). "approved" is reachable solely through
      // adminReviewSubmission, so status can never be forged from here.
      // When the task has an admin-set quota, the same statement also
      // requires Pending+Approved submissions to still be below the quota:
      // the count subquery is evaluated by the database atomically with
      // the status flip, so racing submissions for the last slot cannot
      // both pass on a stale read. Rejected submissions do not count, so
      // a rejection frees a slot for the next worker.
      const quotaGuard =
        submitTask.quota > 0
          ? sql`(select count(*) from completions where task_id = ${submitTask.id} and status in ('submitted', 'approved')) < ${submitTask.quota}`
          : undefined;
      const transitioned = await db
        .update(schema.completions)
        .set({
          status: "submitted",
          proof: args.proof,
          submittedAt: Date.now(),
          linkedAccountId: linked.account?.id ?? completion.linkedAccountId,
          linkedUsername: linked.account?.username ?? completion.linkedUsername,
        })
        .where(
          and(
            eq(schema.completions.id, completion.id),
            eq(schema.completions.userId, user.id),
            eq(schema.completions.status, "in_progress"),
            quotaGuard,
          ),
        )
        .returning();
      if (!transitioned[0]) {
        // Still in progress = the quota guard stopped it, not a double submit.
        const fresh = await db
          .select()
          .from(schema.completions)
          .where(eq(schema.completions.id, completion.id))
          .limit(1);
        if (fresh[0]?.status === "in_progress" && submitTask.quota > 0) {
          return fail(QUOTA_FULL_MESSAGE);
        }
        return fail("Tugas ini sudah dikirim atau selesai.");
      }
      await notify(db, user.id, "Bukti terkirim", "Bukti tugas kamu sedang ditinjau admin.");
      await notifyAdmins(
        db,
        user.id,
        "Bukti tugas baru menunggu tinjauan",
        `${user.name} mengirim bukti untuk "${submitTask.title}"${linked.account ? ` dengan akun tertaut @${linked.account.username}` : ""}. Tinjau per pekerja di Panel Admin.`,
      );
      ctx.invalidateQueries();
      return ok("Bukti terkirim. Reward masuk setelah admin menyetujui.");
    },
  }),

  requestWithdraw: defineAction({
    description: "Requests a balance withdrawal to DANA, OVO, GoPay, or bank.",
    request: z.object({
      token: z.string().max(200),
      amount: z
        .number()
        .int()
        .min(10000, "Penarikan minimal Rp10.000")
        .max(100000000),
      method: z.enum(["dana", "ovo", "gopay", "bank"]),
      accountName: z.string().trim().min(2, "Nama pemilik akun wajib diisi").max(80),
      accountNumber: z.string().trim().min(5, "Nomor akun minimal 5 karakter").max(40),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (user.status === "suspended") return fail("Akun kamu dinonaktifkan admin.");
      if (!emailVerified(user)) return fail(EMAIL_UNVERIFIED_MESSAGE);
      const minWithdraw = await getMinWithdraw(db);
      if (args.amount < minWithdraw) {
        return fail(`Penarikan minimal Rp${minWithdraw.toLocaleString("id-ID")}.`);
      }
      if (args.amount > user.balance) return fail("Saldo tidak cukup untuk penarikan ini.");
      // Atomic guarded deduction: only succeeds while the balance still covers it.
      const deducted = await db
        .update(schema.users)
        .set({ balance: sql`${schema.users.balance} - ${args.amount}` })
        .where(and(eq(schema.users.id, user.id), gte(schema.users.balance, args.amount)))
        .returning();
      if (!deducted[0]) return fail("Saldo tidak cukup untuk penarikan ini.");
      await db.insert(schema.withdrawals).values({
        userId: user.id,
        amount: args.amount,
        method: args.method,
        accountName: args.accountName,
        accountNumber: args.accountNumber,
        status: "pending",
        createdAt: Date.now(),
        reviewedAt: null,
      });
      await db.insert(schema.transactions).values({
        userId: user.id,
        type: "withdraw",
        amount: -args.amount,
        description: `Penarikan ke ${args.method.toUpperCase()} ${args.accountNumber}`,
        status: "pending",
        createdAt: Date.now(),
      });
      await notify(
        db,
        user.id,
        "Penarikan diajukan",
        `Penarikan Rp${args.amount.toLocaleString("id-ID")} sedang diproses admin.`,
      );
      await notifyAdmins(
        db,
        user.id,
        "Penarikan baru menunggu diproses",
        `${user.name} mengajukan penarikan Rp${args.amount.toLocaleString("id-ID")} ke ${args.method.toUpperCase()} ${args.accountNumber} a.n. ${args.accountName}.`,
      );
      ctx.invalidateQueries();
      return ok("Penarikan diajukan dan sedang diproses admin.");
    },
  }),

  updateProfile: defineAction({
    description: "Updates the signed-in user's display name.",
    request: z.object({
      token: z.string().max(200),
      name: z.string().trim().min(2, "Nama minimal 2 karakter").max(60),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      await db.update(schema.users).set({ name: args.name }).where(eq(schema.users.id, user.id));
      ctx.invalidateQueries();
      return ok("Profil diperbarui.", "", toUserOut({ ...user, name: args.name }));
    },
  }),

  changePassword: defineAction({
    description: "Changes the signed-in user's password.",
    request: z.object({
      token: z.string().max(200),
      currentPassword: z.string().min(1).max(100),
      newPassword: z.string().min(8, "Kata sandi baru minimal 8 karakter").max(100),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      const verification = await verifyPassword(
        args.currentPassword,
        user.salt,
        user.passwordHash,
      );
      if (!verification.ok) return fail("Kata sandi saat ini salah.");
      if (!/[a-zA-Z]/.test(args.newPassword) || !/[0-9]/.test(args.newPassword)) {
        return fail("Kata sandi baru harus mengandung huruf dan angka.");
      }
      const salt = randomToken().slice(0, 24);
      const passwordHash = await hashPassword(args.newPassword, salt);
      await db
        .update(schema.users)
        .set({ salt, passwordHash })
        .where(eq(schema.users.id, user.id));
      // Revoke every other session so a stolen token dies with the old password.
      await db
        .delete(schema.sessions)
        .where(
          and(eq(schema.sessions.userId, user.id), ne(schema.sessions.token, args.token)),
        );
      ctx.invalidateQueries();
      return ok("Kata sandi berhasil diganti. Sesi di perangkat lain dikeluarkan.");
    },
  }),

  markNotificationsRead: defineAction({
    description: "Marks all of the user's notifications as read.",
    request: z.object({ token: z.string().max(200) }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      await db
        .update(schema.notifications)
        .set({ isRead: 1 })
        .where(eq(schema.notifications.userId, user.id));
      ctx.invalidateQueries();
      return ok("Notifikasi ditandai sudah dibaca.");
    },
  }),

  createTicket: defineAction({
    description:
      "Creates a support ticket (title, category, message); signed-in users converse with admin in the ticket thread, guests send a one-way message.",
    request: z.object({
      token: z.string().max(200).default(""),
      name: z.string().trim().min(2, "Nama wajib diisi").max(60),
      email: z.string().trim().email("Format email tidak valid").max(120),
      category: z.enum(TICKET_CATEGORIES).default("lainnya"),
      subject: z.string().trim().min(3, "Judul tiket wajib diisi").max(120),
      message: z.string().trim().min(10, "Pesan minimal 10 karakter").max(2000),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      const now = Date.now();
      await db.insert(schema.tickets).values({
        userId: user?.id ?? null,
        // A signed-in ticket always carries the account identity, whatever
        // the form sent, so tickets cannot impersonate another user.
        name: user?.name ?? args.name,
        email: user?.email ?? args.email.toLowerCase(),
        category: args.category,
        subject: args.subject,
        message: args.message,
        status: "open",
        createdAt: now,
        updatedAt: now,
      });
      if (!user || user.role !== "admin") {
        await notifyAdmins(
          db,
          user?.id ?? null,
          "Tiket dukungan baru",
          `${user?.name ?? args.name} membuat tiket “${args.subject}”. Balas dari Panel Admin.`,
        );
      }
      ctx.invalidateQueries();
      return ok(
        user
          ? "Tiket dukungan dibuat. Balasan admin akan muncul di percakapan tiket ini."
          : "Pesan terkirim. Admin akan membalas lewat email kamu.",
      );
    },
  }),

  replyTicket: defineAction({
    description:
      "Adds a reply to a support ticket conversation; the ticket owner and admins can reply until the ticket is closed.",
    request: z.object({
      token: z.string().max(200),
      ticketId: z.number().int().positive(),
      body: z.string().trim().min(2, "Balasan minimal 2 karakter").max(2000),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId))
        .limit(1);
      const ticket = rows[0];
      const isAdmin = user.role === "admin";
      if (!ticket || (!isAdmin && ticket.userId !== user.id)) {
        return fail("Tiket tidak ditemukan.");
      }
      if (ticket.status === "closed") {
        return fail("Tiket ini sudah ditutup. Buat tiket baru bila masih perlu bantuan.");
      }
      const now = Date.now();
      await db.insert(schema.ticketMessages).values({
        ticketId: ticket.id,
        senderUserId: user.id,
        senderRole: isAdmin ? "admin" : "user",
        senderName: isAdmin ? "Dukungan SocialBoost" : user.name,
        body: args.body,
        createdAt: now,
      });
      await db
        .update(schema.tickets)
        .set({
          // Admin reply = Dijawab; owner reply reopens it as Terbuka so
          // admin sees it is waiting again.
          status: isAdmin ? "answered" : "open",
          updatedAt: now,
        })
        .where(eq(schema.tickets.id, ticket.id));
      if (isAdmin && ticket.userId !== null && ticket.userId !== user.id) {
        await notify(
          db,
          ticket.userId,
          "Balasan dukungan",
          `Admin membalas tiket “${ticket.subject}”. Buka halaman Dukungan untuk melihatnya.`,
        );
      }
      if (!isAdmin) {
        const admins = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.role, "admin"));
        for (const admin of admins) {
          if (admin.id === user.id) continue;
          await notify(
            db,
            admin.id,
            "Balasan tiket dukungan",
            `${user.name} membalas tiket “${ticket.subject}”.`,
          );
        }
      }
      ctx.invalidateQueries();
      return ok(isAdmin ? "Balasan terkirim ke pengguna." : "Balasan terkirim ke dukungan.");
    },
  }),

  adminCreateTask: defineAction({
    description: "Admin: adds a new task to the catalog.",
    request: z.object({
      token: z.string().max(200),
      platform: z.enum(["instagram", "tiktok", "youtube", "telegram"]),
      title: z.string().trim().min(3, "Judul tugas wajib diisi").max(120),
      description: z.string().trim().min(5, "Deskripsi wajib diisi").max(500),
      reward: z.number().int().min(50, "Reward minimal Rp50").max(1000000),
      estMinutes: z.number().int().min(1).max(120),
      targetUrl: z.string().trim().max(500).default(""),
      proofHint: z.string().trim().max(120).default(""),
      popular: z.boolean().default(false),
      // Max workers (Pending+Approved submissions); 0 = unlimited.
      quota: z.number().int().min(0).max(1000000).default(0),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa menambah tugas.");
      if (args.targetUrl && !/^https?:\/\//i.test(args.targetUrl)) {
        return fail("Tautan tugas harus diawali http:// atau https://");
      }
      const policyError = taskPolicyError(args.title, args.description);
      if (policyError) return fail(policyError);
      await db.insert(schema.tasks).values({
        platform: args.platform,
        title: args.title,
        description: args.description,
        reward: args.reward,
        estMinutes: args.estMinutes,
        targetUrl: args.targetUrl,
        proofHint: args.proofHint || "Username akun kamu",
        active: 1,
        popular: args.popular ? 1 : 0,
        quota: args.quota,
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return ok("Tugas baru ditambahkan.");
    },
  }),

  adminUpdateTask: defineAction({
    description: "Admin: updates a task's title, instructions, reward, target link, and flags.",
    request: z.object({
      token: z.string().max(200),
      taskId: z.number().int().positive(),
      title: z.string().trim().min(3, "Judul tugas wajib diisi").max(120),
      description: z.string().trim().min(5, "Deskripsi wajib diisi").max(500),
      reward: z.number().int().min(50, "Reward minimal Rp50").max(1000000),
      estMinutes: z.number().int().min(1).max(120),
      targetUrl: z.string().trim().max(500),
      proofHint: z.string().trim().max(120),
      active: z.boolean(),
      popular: z.boolean(),
      // Max workers (Pending+Approved submissions); 0 = unlimited.
      quota: z.number().int().min(0).max(1000000).default(0),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa mengubah tugas.");
      if (args.targetUrl && !/^https?:\/\//i.test(args.targetUrl)) {
        return fail("Tautan tugas harus diawali http:// atau https://");
      }
      const policyError = taskPolicyError(args.title, args.description);
      if (policyError) return fail(policyError);
      const existingTask = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.id, args.taskId))
        .limit(1);
      if (existingTask[0]?.campaignId) {
        return fail("Tugas kampanye tidak bisa diubah manual. Kelola lewat kampanyenya.");
      }
      if (existingTask[0]?.orderId) {
        return fail("Tugas pesanan pengiklan tidak bisa diubah manual. Kelola lewat pesanannya.");
      }
      await db
        .update(schema.tasks)
        .set({
          title: args.title,
          description: args.description,
          reward: args.reward,
          estMinutes: args.estMinutes,
          targetUrl: args.targetUrl,
          proofHint: args.proofHint || "Username akun kamu",
          active: args.active ? 1 : 0,
          popular: args.popular ? 1 : 0,
          quota: args.quota,
        })
        .where(eq(schema.tasks.id, args.taskId));
      ctx.invalidateQueries();
      return ok("Tugas diperbarui. Reward baru berlaku untuk pengerjaan berikutnya.");
    },
  }),

  adminDeleteTask: defineAction({
    description: "Admin: deletes a task that nobody has started yet.",
    request: z.object({ token: z.string().max(200), taskId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa menghapus tugas.");
      const existingTask = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.id, args.taskId))
        .limit(1);
      if (existingTask[0]?.campaignId) {
        return fail("Tugas kampanye tidak bisa dihapus manual. Batalkan kampanyenya bila perlu.");
      }
      if (existingTask[0]?.orderId) {
        return fail("Tugas pesanan pengiklan tidak bisa dihapus manual. Kelola lewat pesanannya.");
      }
      const taken = await db
        .select()
        .from(schema.completions)
        .where(eq(schema.completions.taskId, args.taskId))
        .limit(1);
      if (taken.length > 0) {
        return fail("Tugas sudah pernah dikerjakan pengguna. Nonaktifkan saja agar riwayat tetap utuh.");
      }
      await db.delete(schema.tasks).where(eq(schema.tasks.id, args.taskId));
      ctx.invalidateQueries();
      return ok("Tugas dihapus.");
    },
  }),

  adminUpdateSettings: defineAction({
    description: "Admin: sets the minimum withdrawal amount.",
    request: z.object({
      token: z.string().max(200),
      minWithdraw: z
        .number()
        .int()
        .min(10000, "Minimum withdraw paling rendah Rp10.000")
        .max(10000000, "Minimum withdraw paling tinggi Rp10.000.000"),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa mengubah pengaturan.");
      const existing = await getSettingsRow(db);
      if (existing) {
        await db
          .update(schema.settings)
          .set({ minWithdraw: args.minWithdraw })
          .where(eq(schema.settings.id, 1));
      } else {
        await db.insert(schema.settings).values({ id: 1, minWithdraw: args.minWithdraw });
      }
      ctx.invalidateQueries();
      return ok(
        `Minimum withdraw diatur menjadi Rp${args.minWithdraw.toLocaleString("id-ID")}.`,
      );
    },
  }),

  adminUpdatePublicUrl: defineAction({
    description:
      "Admin: sets the public base URL of the deployed site; referral links are built from it.",
    request: z.object({
      token: z.string().max(200),
      publicBaseUrl: z.string().trim().max(300),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa mengubah pengaturan.");
      const normalized = normalizePublicBaseUrl(args.publicBaseUrl);
      if ("error" in normalized) return fail(normalized.error);
      const existing = await getSettingsRow(db);
      if (existing) {
        await db
          .update(schema.settings)
          .set({ publicBaseUrl: normalized.url })
          .where(eq(schema.settings.id, 1));
      } else {
        await db
          .insert(schema.settings)
          .values({ id: 1, minWithdraw: DEFAULT_MIN_WITHDRAW, publicBaseUrl: normalized.url });
      }
      ctx.invalidateQueries();
      return ok(
        normalized.url
          ? `URL publik disimpan. Link referral sekarang memakai ${normalized.url}/?ref=KODE.`
          : "URL publik dikosongkan. Link referral nonaktif, pengguna membagikan kode saja.",
      );
    },
  }),

  adminUpdateSupportEmail: defineAction({
    description:
      "Admin: sets the public support email shown on the Support page and footer (empty hides it).",
    request: z.object({
      token: z.string().max(200),
      supportEmail: z.string().trim().max(200),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa mengubah pengaturan.");
      const supportEmail = args.supportEmail.trim().toLowerCase();
      if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
        return fail("Format email support tidak valid.");
      }
      const existing = await getSettingsRow(db);
      if (existing) {
        await db
          .update(schema.settings)
          .set({ supportEmail })
          .where(eq(schema.settings.id, 1));
      } else {
        await db
          .insert(schema.settings)
          .values({ id: 1, minWithdraw: DEFAULT_MIN_WITHDRAW, supportEmail });
      }
      ctx.invalidateQueries();
      return ok(
        supportEmail
          ? `Email support disimpan dan ditampilkan di halaman Support dan footer: ${supportEmail}.`
          : "Email support dikosongkan dan tidak ditampilkan.",
      );
    },
  }),

  adminUpdateSupportTelegram: defineAction({
    description:
      "Admin: sets the official SocialBoost Telegram support link/username shown as a Chat Telegram button on the Dukungan page (empty hides it).",
    request: z.object({
      token: z.string().max(200),
      supportTelegramUrl: z.string().trim().max(300),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user || user.role !== "admin") return fail("Hanya admin yang bisa mengubah pengaturan.");
      const normalized = normalizeSupportTelegramUrl(args.supportTelegramUrl);
      if ("error" in normalized) return fail(normalized.error);
      const existing = await getSettingsRow(db);
      if (existing) {
        await db
          .update(schema.settings)
          .set({ supportTelegramUrl: normalized.url, supportTelegramSeeded: 1 })
          .where(eq(schema.settings.id, 1));
      } else {
        await db.insert(schema.settings).values({
          id: 1,
          minWithdraw: DEFAULT_MIN_WITHDRAW,
          supportTelegramUrl: normalized.url,
          supportTelegramSeeded: 1,
        });
      }
      ctx.invalidateQueries();
      return ok(
        normalized.url
          ? `Telegram dukungan disimpan. Tombol Chat Telegram sekarang membuka ${normalized.url}.`
          : "Telegram dukungan dikosongkan. Tombol Chat Telegram tidak ditampilkan.",
      );
    },
  }),

  adminUpdatePaymentMethod: defineAction({
    description:
      "Admin: saves the payment account (owner name, number, bank name, or QRIS image) for DANA/GoPay/OVO/Bank/QRIS and activates or deactivates that method at checkout.",
    request: z.object({
      token: z.string().max(200),
      method: z.enum(PAYMENT_METHOD_KEYS),
      accountName: z.string().trim().max(100, "Nama pemilik maksimal 100 karakter"),
      // For QRIS this carries the optional payload string (<=600 chars);
      // for other methods it is the destination account number.
      accountNumber: z.string().trim().max(600, "Nomor akun / payload QRIS terlalu panjang"),
      bankName: z.string().trim().max(100, "Nama bank maksimal 100 karakter").default(""),
      // QRIS only: "default" (bundled image) or a replacement image data URL.
      qrImage: z
        .string()
        .max(1_600_000, "Gambar QRIS terlalu besar. Pilih gambar yang lebih kecil.")
        .default(""),
      active: z.boolean(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa mengubah metode pembayaran.");
      }
      const label = PAYMENT_METHOD_LABELS[args.method];
      const accountName = args.accountName.trim();
      // QRIS has no bank name; its accountNumber column stores the
      // optional QRIS payload for dynamic amounts (whitespace stripped).
      const accountNumber =
        args.method === "qris"
          ? args.accountNumber.replace(/\s+/g, "")
          : args.accountNumber.trim();
      if (
        args.method === "qris" &&
        accountNumber &&
        !isValidQrisPayload(accountNumber)
      ) {
        return fail(
          "Kode payload QRIS tidak valid. Kosongkan untuk memakai QRIS bawaan ULTRAMANSHOP, atau tempel payload QRIS yang benar (diawali 000201 dan diakhiri kode CRC 4 karakter).",
        );
      }
      const bankName = args.method === "bank" ? args.bankName.trim() : "";
      let qrImage = "";
      if (args.method === "qris") {
        const raw = args.qrImage.trim();
        if (raw && raw !== QR_IMAGE_DEFAULT) {
          if (!QR_IMAGE_DATA_URL.test(raw)) {
            return fail("Gambar QRIS harus berupa gambar PNG, JPG, atau WebP.");
          }
          qrImage = raw;
        }
        // "" / "default" stores "" = bundled default QRIS image.
      }
      if (
        args.method !== "qris" &&
        accountNumber &&
        !/^[0-9+\-\s]+$/.test(accountNumber)
      ) {
        return fail(
          `Nomor ${args.method === "bank" ? "rekening" : "akun"} ${label} hanya boleh berisi angka, spasi, tanda hubung, atau +.`,
        );
      }
      if (args.active) {
        if (accountName.length < 2) {
          return fail(`Nama pemilik akun ${label} wajib diisi sebelum metode diaktifkan.`);
        }
        if (
          args.method !== "qris" &&
          accountNumber.replace(/[^0-9]/g, "").length < 5
        ) {
          return fail(
            `Nomor ${args.method === "bank" ? "rekening" : "akun/HP"} ${label} wajib diisi (minimal 5 digit) sebelum metode diaktifkan.`,
          );
        }
        if (args.method === "bank" && bankName.length < 2) {
          return fail("Nama bank wajib diisi sebelum metode Bank diaktifkan.");
        }
      }
      const values = {
        method: args.method,
        accountName,
        accountNumber,
        bankName,
        qrImage,
        active: args.active ? 1 : 0,
        updatedAt: Date.now(),
      };
      const existing = await db
        .select()
        .from(schema.paymentMethods)
        .where(eq(schema.paymentMethods.method, args.method))
        .limit(1);
      if (existing[0]) {
        await db
          .update(schema.paymentMethods)
          .set(values)
          .where(eq(schema.paymentMethods.method, args.method));
      } else {
        await db.insert(schema.paymentMethods).values(values);
      }
      ctx.invalidateQueries();
      return ok(
        args.active
          ? args.method === "qris"
            ? accountNumber || !qrImage
              ? `Metode QRIS aktif. Pembeli yang memilih QRIS scan kode QR a.n. ${accountName} dengan nominal yang sudah terisi otomatis persis total belanja, lalu unggah foto bukti pembayaran.`
              : `Metode QRIS aktif dengan gambar QRIS a.n. ${accountName}. Karena kode payload QRIS kosong, pembeli mengetik nominal manual dari gambar statis — isi payload-nya agar nominal terisi otomatis.`
            : `Metode ${label} aktif. Pembeli yang memilih ${label} akan melihat tujuan ${paymentDestinationText({ method: args.method, accountName, accountNumber, bankName })}.`
          : `Metode ${label} disimpan dan dinonaktifkan. Metode ini tidak tampil saat checkout.`,
      );
    },
  }),

  adminManageUser: defineAction({
    description:
      "Admin: changes a user's role, suspends/reactivates their account, or manually verifies/unverifies their email (no email service).",
    request: z.object({
      token: z.string().max(200),
      userId: z.number().int().positive(),
      role: z.enum(["user", "admin"]).optional(),
      status: z.enum(["active", "suspended"]).optional(),
      emailVerified: z.boolean().optional(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa mengelola pengguna.");
      if (args.userId === admin.id) return fail("Kamu tidak bisa mengubah peran/status akunmu sendiri.");
      const rows = await db.select().from(schema.users).where(eq(schema.users.id, args.userId)).limit(1);
      const target = rows[0];
      if (!target) return fail("Pengguna tidak ditemukan.");
      if (target.role === "admin" && (args.role === "user" || args.status === "suspended")) {
        const admins = await db
          .select()
          .from(schema.users)
          .where(and(eq(schema.users.role, "admin"), eq(schema.users.status, "active")));
        if (admins.length <= 1) return fail("Harus ada minimal satu admin aktif.");
      }
      await db
        .update(schema.users)
        .set({
          role: args.role ?? target.role,
          status: args.status ?? target.status,
          emailVerified:
            args.emailVerified === undefined
              ? target.emailVerified
              : args.emailVerified
                ? 1
                : 0,
          // Manual verification supersedes any pending email link.
          ...(args.emailVerified === true
            ? { emailVerifyTokenHash: "", emailVerifyExpiresAt: 0 }
            : {}),
        })
        .where(eq(schema.users.id, target.id));
      if (args.status === "suspended") {
        await db.delete(schema.sessions).where(eq(schema.sessions.userId, target.id));
      }
      await notify(
        db,
        target.id,
        args.emailVerified === true
          ? "Email terverifikasi"
          : args.emailVerified === false
            ? "Email belum terverifikasi"
            : "Akun diperbarui admin",
        args.emailVerified === true
          ? "Email kamu sudah diverifikasi admin. Kamu sekarang bisa mengerjakan tugas dan menarik saldo."
          : args.emailVerified === false
            ? "Status verifikasi email kamu dicabut admin. Kamu tidak bisa mengerjakan tugas atau menarik saldo sampai diverifikasi lagi."
            : args.status === "suspended"
              ? "Akun kamu dinonaktifkan admin. Hubungi support untuk bantuan."
              : args.status === "active"
                ? "Akun kamu diaktifkan kembali oleh admin."
                : `Peran akun kamu diubah menjadi ${args.role === "admin" ? "admin" : "pengguna"}.`,
      );
      ctx.invalidateQueries();
      return ok(
        args.emailVerified === true
          ? `Email ${target.name} (${target.email}) terverifikasi. Pengguna bisa mengerjakan tugas dan menarik saldo.`
          : args.emailVerified === false
            ? `Verifikasi email ${target.name} dicabut.`
            : `Pengguna ${target.name} diperbarui.`,
      );
    },
  }),

  adminReviewSubmission: defineAction({
    description: "Admin: approves or rejects a submitted task proof (with an optional rejection reason shown to the worker); approval credits the reward once.",
    request: z.object({
      token: z.string().max(200),
      completionId: z.number().int().positive(),
      approve: z.boolean(),
      note: z.string().trim().max(300).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa meninjau bukti.");
      const rows = await db
        .select()
        .from(schema.completions)
        .where(eq(schema.completions.id, args.completionId))
        .limit(1);
      const completion = rows[0];
      if (!completion || completion.status !== "submitted") return fail("Pengajuan tidak ditemukan.");
      const ownerRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, completion.userId))
        .limit(1);
      const owner = ownerRows[0];
      if (!owner) return fail("Pengguna tidak ditemukan.");
      const taskRows = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.id, completion.taskId))
        .limit(1);
      const task = taskRows[0];
      const taskTitle = task?.title ?? "Tugas";

      // Conditional transition: only the first review wins, so a reward can
      // never be credited twice for the same submission.
      const transitioned = await db
        .update(schema.completions)
        .set({
          status: args.approve ? "approved" : "rejected",
          reviewedAt: Date.now(),
          reviewNote: args.note,
        })
        .where(
          and(
            eq(schema.completions.id, completion.id),
            eq(schema.completions.status, "submitted"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pengajuan ini sudah ditinjau sebelumnya.");

      if (!args.approve) {
        // A proof that was already submitted when its campaign got cancelled
        // had its unit reserved (not refunded yet); rejecting it now returns
        // that unit to the advertiser exactly once, because this conditional
        // transition above only succeeds for the first review.
        if (task?.campaignId) {
          const campaignRows = await db
            .select()
            .from(schema.campaigns)
            .where(eq(schema.campaigns.id, task.campaignId))
            .limit(1);
          const campaign = campaignRows[0];
          if (campaign && campaign.status === "cancelled") {
            await db
              .update(schema.campaigns)
              .set({
                refundedAmount: sql`${schema.campaigns.refundedAmount} + ${campaign.unitPrice}`,
              })
              .where(eq(schema.campaigns.id, campaign.id));
            await creditAdvertiser(
              db,
              campaign.userId,
              campaign.unitPrice,
              "campaign_refund",
              `Refund 1 unit kampanye ${SERVICES[campaign.serviceKey as ServiceKey]?.label ?? ""} (bukti ditolak)`,
              campaign.id,
            );
          }
        }
        await notify(
          db,
          owner.id,
          "Bukti ditolak",
          `Bukti untuk "${taskTitle}" belum valid${args.note ? `: ${args.note}` : ""}. Kamu bisa mengerjakan ulang tugasnya.`,
        );
        ctx.invalidateQueries();
        return ok("Bukti ditolak (Rejected).");
      }

      await db
        .update(schema.users)
        .set({
          balance: sql`${schema.users.balance} + ${completion.reward}`,
          totalEarned: sql`${schema.users.totalEarned} + ${completion.reward}`,
          xp: sql`${schema.users.xp} + ${Math.max(10, Math.round(completion.reward / 10))}`,
        })
        .where(eq(schema.users.id, owner.id));
      await db.insert(schema.transactions).values({
        userId: owner.id,
        type: "reward",
        amount: completion.reward,
        description: `Reward tugas: ${taskTitle}`,
        status: "completed",
        createdAt: Date.now(),
      });
      await notify(
        db,
        owner.id,
        "Reward masuk",
        `Rp${completion.reward.toLocaleString("id-ID")} dari "${taskTitle}" masuk ke saldo kamu.`,
      );

      // Campaign progress: an approved proof fulfils one ordered unit.
      if (task?.campaignId) {
        const incremented = await db
          .update(schema.campaigns)
          .set({ fulfilled: sql`${schema.campaigns.fulfilled} + 1` })
          .where(
            and(
              eq(schema.campaigns.id, task.campaignId),
              lt(schema.campaigns.fulfilled, schema.campaigns.quantity),
            ),
          )
          .returning();
        const campaign = incremented[0];
        if (campaign && campaign.fulfilled >= campaign.quantity && campaign.status === "active") {
          await db
            .update(schema.campaigns)
            .set({ status: "completed", finishedAt: Date.now() })
            .where(
              and(eq(schema.campaigns.id, campaign.id), eq(schema.campaigns.status, "active")),
            );
          await db
            .update(schema.tasks)
            .set({ active: 0 })
            .where(eq(schema.tasks.id, task.id));
          await notify(
            db,
            campaign.userId,
            "Kampanye selesai",
            `Kampanye ${SERVICES[campaign.serviceKey as ServiceKey]?.label ?? ""} terpenuhi ${campaign.fulfilled}/${campaign.quantity}.`,
          );
        }
      }

      // Advertiser order progress: an approved proof fulfils one ordered
      // unit; reaching the ordered quantity completes the order.
      if (task?.orderId) {
        const orderRows = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.id, task.orderId))
          .limit(1);
        const order = orderRows[0];
        if (order && (order.status === "processing" || order.status === "payment_success")) {
          const taskCompletions = await db
            .select()
            .from(schema.completions)
            .where(eq(schema.completions.taskId, task.id));
          const approvedCount = taskCompletions.filter(
            (c) => c.status === "approved",
          ).length;
          if (approvedCount >= order.quantity) {
            const done = await db
              .update(schema.orders)
              .set({ status: "completed", completedAt: Date.now(), updatedAt: Date.now() })
              .where(
                and(
                  eq(schema.orders.id, order.id),
                  eq(schema.orders.status, order.status),
                ),
              )
              .returning();
            if (done[0]) {
              await db
                .update(schema.tasks)
                .set({ active: 0 })
                .where(eq(schema.tasks.id, task.id));
              await recordOrderHistory(
                db,
                order.id,
                order.status,
                "completed",
                admin.id,
                `Pesanan selesai dikerjakan pekerja (${approvedCount}/${order.quantity})`,
              );
              await notify(
                db,
                order.userId,
                "Pesanan selesai",
                `Pesanan ${order.orderCode} (${order.serviceName} × ${order.quantity.toLocaleString("id-ID")}) selesai dikerjakan pekerja. Status: Selesai.`,
              );
            }
          } else if (order.status === "payment_success") {
            await db
              .update(schema.orders)
              .set({ status: "processing", updatedAt: Date.now() })
              .where(eq(schema.orders.id, order.id));
            await recordOrderHistory(
              db,
              order.id,
              "payment_success",
              "processing",
              admin.id,
              `Pekerja mulai mengerjakan pesanan (${approvedCount}/${order.quantity} selesai)`,
            );
          }
        }
      }

      // Referral bonus: paid exactly once, only after the invited friend's
      // first approved task, and only to an active referrer.
      if (owner.referredBy && owner.referralBonusPaid === 0) {
        const claimed = await db
          .update(schema.users)
          .set({ referralBonusPaid: 1 })
          .where(
            and(eq(schema.users.id, owner.id), eq(schema.users.referralBonusPaid, 0)),
          )
          .returning();
        if (claimed[0]) {
          const refRows = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.id, owner.referredBy))
            .limit(1);
          const referrer = refRows[0];
          if (referrer && referrer.status === "active" && referrer.id !== owner.id) {
            await db
              .update(schema.users)
              .set({
                balance: sql`${schema.users.balance} + ${REFERRAL_BONUS}`,
                totalEarned: sql`${schema.users.totalEarned} + ${REFERRAL_BONUS}`,
              })
              .where(eq(schema.users.id, referrer.id));
            await db.insert(schema.transactions).values({
              userId: referrer.id,
              type: "referral",
              amount: REFERRAL_BONUS,
              description: `Bonus referral dari ${owner.name}`,
              status: "completed",
              createdAt: Date.now(),
            });
            await notify(
              db,
              referrer.id,
              "Bonus referral masuk",
              `Rp${REFERRAL_BONUS.toLocaleString("id-ID")} dari referral ${owner.name}.`,
            );
          }
        }
      }
      ctx.invalidateQueries();
      return ok("Bukti disetujui (Approved), reward masuk ke saldo pengguna.");
    },
  }),

  adminReviewWithdrawal: defineAction({
    description:
      "Admin: moves a withdrawal to Processing, Completed (after manual payout, with transfer proof screenshot/link/reference shown to the user), or Rejected (refunds balance).",
    request: z.object({
      token: z.string().max(200),
      withdrawalId: z.number().int().positive(),
      decision: z.enum(["processing", "completed", "rejected"]),
      // Transfer proof for Completed: screenshot data URL (downscaled in
      // the browser), proof link, or transfer reference number.
      transferProof: z
        .string()
        .trim()
        .max(PROOF_IMAGE_MAX_CHARS, "Bukti transfer terlalu besar. Gunakan gambar yang lebih kecil.")
        .default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa memproses penarikan.");
      const rows = await db
        .select()
        .from(schema.withdrawals)
        .where(eq(schema.withdrawals.id, args.withdrawalId))
        .limit(1);
      const withdrawal = rows[0];
      if (!withdrawal) return fail("Penarikan tidak ditemukan.");
      const transferProof = args.transferProof.trim();
      if (
        transferProof &&
        transferProof.startsWith("data:") &&
        !PROOF_IMAGE_DATA_URL.test(transferProof)
      ) {
        return fail("Bukti transfer harus berupa gambar PNG, JPG, atau WebP, tautan bukti, atau nomor referensi transfer.");
      }
      // A withdrawal completed before transfer proof existed can still get
      // its proof attached afterwards.
      if (withdrawal.status === "completed" && args.decision === "completed") {
        if (transferProof.length < 3) {
          return fail("Isi bukti transfer (screenshot, tautan bukti, atau nomor referensi) untuk penarikan yang sudah Completed ini.");
        }
        await db
          .update(schema.withdrawals)
          .set({ transferProof })
          .where(eq(schema.withdrawals.id, withdrawal.id));
        await notify(
          db,
          withdrawal.userId,
          "Bukti transfer penarikan tersedia",
          `Bukti transfer penarikan Rp${withdrawal.amount.toLocaleString("id-ID")} sudah ditambahkan admin. Lihat di halaman Withdraw / Riwayat Transaksi.`,
        );
        ctx.invalidateQueries();
        return ok("Bukti transfer disimpan dan tampil ke pengguna.");
      }
      if (withdrawal.status !== "pending" && withdrawal.status !== "processing") {
        return fail("Penarikan tidak ditemukan atau sudah selesai diproses.");
      }
      if (args.decision === "completed" && transferProof.length < 3) {
        return fail("Sertakan bukti transfer dulu (upload screenshot, tautan bukti, atau nomor referensi transfer) sebelum menandai Completed, agar pengguna tahu uangnya benar-benar sudah dikirim.");
      }
      if (args.decision === "processing" && withdrawal.status !== "pending") {
        return fail("Penarikan ini sudah dalam status Processing.");
      }
      const ownerRows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, withdrawal.userId))
        .limit(1);
      const owner = ownerRows[0];
      if (!owner) return fail("Pengguna tidak ditemukan.");

      const transitioned = await db
        .update(schema.withdrawals)
        .set({
          status: args.decision,
          transferProof:
            args.decision === "completed" ? transferProof : withdrawal.transferProof,
          reviewedAt: args.decision === "processing" ? withdrawal.reviewedAt : Date.now(),
        })
        .where(
          and(
            eq(schema.withdrawals.id, withdrawal.id),
            eq(schema.withdrawals.status, withdrawal.status),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Penarikan ini sudah diproses sebelumnya.");

      const openTx = await db
        .select()
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.userId, owner.id),
            eq(schema.transactions.type, "withdraw"),
            eq(schema.transactions.amount, -withdrawal.amount),
          ),
        )
        .orderBy(desc(schema.transactions.id));
      const tx = openTx.find((t) => t.status === "pending" || t.status === "processing");
      if (tx) {
        await db
          .update(schema.transactions)
          .set({ status: args.decision })
          .where(eq(schema.transactions.id, tx.id));
      }

      if (args.decision === "processing") {
        await notify(
          db,
          owner.id,
          "Penarikan diproses",
          `Penarikan Rp${withdrawal.amount.toLocaleString("id-ID")} sedang diproses admin (Processing).`,
        );
        ctx.invalidateQueries();
        return ok("Penarikan ditandai Processing.");
      }
      if (args.decision === "completed") {
        await notify(
          db,
          owner.id,
          "Penarikan berhasil",
          `Rp${withdrawal.amount.toLocaleString("id-ID")} sudah dikirim ke ${withdrawal.method.toUpperCase()} ${withdrawal.accountNumber}. Bukti transfer dari admin bisa dilihat di halaman Withdraw / Riwayat Transaksi.`,
        );
        ctx.invalidateQueries();
        return ok("Penarikan ditandai Completed beserta bukti transfernya. Bukti tampil ke pengguna di Withdraw / Riwayat Transaksi.");
      }
      await db
        .update(schema.users)
        .set({ balance: sql`${schema.users.balance} + ${withdrawal.amount}` })
        .where(eq(schema.users.id, owner.id));
      await db.insert(schema.transactions).values({
        userId: owner.id,
        type: "refund",
        amount: withdrawal.amount,
        description: "Pengembalian saldo penarikan ditolak",
        status: "completed",
        createdAt: Date.now(),
      });
      await notify(
        db,
        owner.id,
        "Penarikan ditolak",
        `Saldo Rp${withdrawal.amount.toLocaleString("id-ID")} dikembalikan ke dompet kamu.`,
      );
      ctx.invalidateQueries();
      return ok("Penarikan ditolak (Rejected) dan saldo dikembalikan.");
    },
  }),


  requestTopup: defineAction({
    description:
      "Advertiser: requests a manual balance top-up with an uploaded photo/screenshot of the transfer proof; credited only after admin approval.",
    request: z.object({
      token: z.string().max(200),
      amount: z
        .number()
        .int()
        .min(10000, "Isi saldo minimal Rp10.000")
        .max(100000000, "Isi saldo maksimal Rp100.000.000"),
      method: z.enum(["dana", "ovo", "gopay", "bank", "qris"]),
      // Payment proof is a photo/screenshot upload (data URL, downscaled
      // in the browser) — never a typed reference or link.
      proof: z
        .string()
        .trim()
        .min(100, "Unggah foto/screenshot bukti transfer dulu")
        .max(PROOF_IMAGE_MAX_CHARS, "Foto bukti transfer terlalu besar. Gunakan screenshot yang lebih kecil."),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (!PROOF_IMAGE_DATA_URL.test(args.proof)) {
        return fail(
          "Bukti transfer harus berupa unggahan foto/screenshot pembayaran (PNG, JPG, atau WebP), bukan teks atau tautan.",
        );
      }
      const destination = await usablePaymentMethod(db, args.method);
      if (!destination) {
        return fail(
          `Metode ${PAYMENT_METHOD_LABELS[args.method]} belum aktif. Pilih metode pembayaran lain atau hubungi admin lewat Support.`,
        );
      }
      const pending = await db
        .select()
        .from(schema.advertiserTopups)
        .where(
          and(
            eq(schema.advertiserTopups.userId, user.id),
            eq(schema.advertiserTopups.status, "pending"),
          ),
        );
      if (pending.length >= 5) {
        return fail("Kamu masih punya 5 pengajuan isi saldo yang menunggu. Tunggu admin meninjaunya dulu.");
      }
      await db.insert(schema.advertiserTopups).values({
        userId: user.id,
        amount: args.amount,
        method: args.method,
        accountName: destination.accountName,
        accountNumber: destination.accountNumber,
        bankName: destination.bankName,
        qrImage: destination.qrImage,
        proof: args.proof,
        status: "pending",
        createdAt: Date.now(),
        reviewedAt: null,
      });
      await notifyAdmins(
        db,
        user.id,
        "Isi saldo pengiklan menunggu persetujuan",
        `${user.name} mengajukan isi saldo pengiklan Rp${args.amount.toLocaleString("id-ID")} via ${PAYMENT_METHOD_LABELS[args.method]}. Periksa bukti transfernya di Panel Admin.`,
      );
      await notify(
        db,
        user.id,
        "Isi saldo diajukan",
        `Pengajuan isi saldo pengiklan Rp${args.amount.toLocaleString("id-ID")} menunggu persetujuan admin.`,
      );
      ctx.invalidateQueries();
      return ok("Pengajuan isi saldo terkirim. Saldo pengiklan bertambah setelah admin menyetujui foto bukti transfermu.");
    },
  }),

  createOrder: defineAction({
    description:
      "Buyer: checks out a manual service order; pays by manual transfer (verified by admin) or from verified advertiser balance.",
    request: z.object({
      token: z.string().max(200),
      serviceId: z.number().int().positive(),
      targetUrl: z.string().trim().min(8, "Link target wajib diisi").max(500),
      quantity: z
        .number()
        .int()
        .min(1, "Jumlah minimal 1")
        .max(
          MAX_ORDER_QUANTITY,
          "Jumlah maksimal 10.000 per pesanan karena pemenuhan dilakukan manual oleh admin/pekerja",
        ),
      paymentChoice: z.enum(["dana", "gopay", "ovo", "bank", "qris", "balance"]),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      await ensureServices(db);
      const serviceRows = await db
        .select()
        .from(schema.services)
        .where(eq(schema.services.id, args.serviceId))
        .limit(1);
      const service = serviceRows[0];
      if (!service || service.active !== 1) {
        return fail("Layanan ini tidak tersedia. Pilih layanan lain.");
      }
      const effectiveMax = Math.min(service.maxQuantity, MAX_ORDER_QUANTITY);
      if (args.quantity < service.minQuantity || args.quantity > effectiveMax) {
        return fail(
          `Jumlah untuk ${service.name} harus antara ${service.minQuantity.toLocaleString("id-ID")} dan ${effectiveMax.toLocaleString("id-ID")}. Batas maksimum 10.000 per pesanan karena pemenuhan dilakukan manual oleh admin/pekerja.`,
        );
      }
      let parsed: URL;
      try {
        parsed = new URL(args.targetUrl);
      } catch {
        return fail(
          `Link target tidak valid. Contoh: ${service.targetHint || "https://…"}`,
        );
      }
      if (parsed.protocol !== "https:") {
        return fail("Link target harus diawali https://");
      }
      if (parsed.username || parsed.password) {
        return fail("Link target tidak boleh berisi kredensial.");
      }
      const hosts = PLATFORM_HOSTS[service.platform] ?? [];
      if (
        hosts.length > 0 &&
        !hosts.some(
          (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
        )
      ) {
        return fail(
          `Link target untuk layanan ${PLATFORM_LABELS[service.platform] ?? service.platform} harus dari ${hosts.join(" / ")}. Contoh: ${service.targetHint}`,
        );
      }
      const policyError = taskPolicyError(service.name, args.targetUrl);
      if (policyError) return fail(policyError);
      // Price and total are computed server-side from the admin-set price;
      // the client only sends service/link/quantity/payment choice.
      const totalPrice = orderTotalPrice(service.pricePer1000, args.quantity);
      if (totalPrice <= 0) {
        return fail("Harga layanan ini belum diatur dengan benar. Hubungi admin.");
      }
      const myOrders = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.userId, user.id));
      const unpaid = myOrders.filter(
        (o) => o.status === "awaiting_payment" || o.status === "awaiting_verification",
      ).length;
      if (unpaid >= 10) {
        return fail(
          "Kamu masih punya 10 pesanan yang menunggu pembayaran/verifikasi. Selesaikan dulu sebelum membuat pesanan baru.",
        );
      }
      const payFromBalance = args.paymentChoice === "balance";
      // Transfer destination comes only from the admin-saved payment
      // method; the buyer never types an account number. The account
      // shown at checkout is snapshotted onto the order below.
      const destination =
        args.paymentChoice === "balance"
          ? null
          : await usablePaymentMethod(db, args.paymentChoice);
      if (!payFromBalance && !destination) {
        return fail(
          `Metode ${PAYMENT_METHOD_LABELS[args.paymentChoice as PaymentMethodKey]} belum aktif. Pilih metode pembayaran lain atau bayar dari saldo pengiklan.`,
        );
      }
      if (payFromBalance) {
        if (totalPrice > user.advertiserBalance) {
          return fail(
            `Saldo pengiklan tidak cukup. Total harga Rp${totalPrice.toLocaleString("id-ID")}, saldo kamu Rp${user.advertiserBalance.toLocaleString("id-ID")}. Pilih transfer manual atau isi saldo dulu.`,
          );
        }
        // Atomic guarded deduction: balance can never go negative. The
        // balance itself was verified by admin when it was topped up, so a
        // balance payment counts as verified payment.
        const deducted = await db
          .update(schema.users)
          .set({
            advertiserBalance: sql`${schema.users.advertiserBalance} - ${totalPrice}`,
          })
          .where(
            and(
              eq(schema.users.id, user.id),
              gte(schema.users.advertiserBalance, totalPrice),
            ),
          )
          .returning();
        if (!deducted[0]) return fail("Saldo pengiklan tidak cukup untuk pesanan ini.");
      }
      const now = Date.now();
      let orderCode = "";
      for (let i = 0; i < 5; i++) {
        const candidate = `SB-${now.toString(36).toUpperCase()}${Math.floor(
          100 + Math.random() * 900,
        )}`;
        const clash = await db
          .select()
          .from(schema.orders)
          .where(eq(schema.orders.orderCode, candidate))
          .limit(1);
        if (clash.length === 0) {
          orderCode = candidate;
          break;
        }
      }
      if (!orderCode) {
        if (payFromBalance) {
          await db
            .update(schema.users)
            .set({
              advertiserBalance: sql`${schema.users.advertiserBalance} + ${totalPrice}`,
            })
            .where(eq(schema.users.id, user.id));
        }
        return fail("Pesanan gagal dibuat, coba lagi.");
      }
      let order: OrderRow | undefined;
      try {
        const inserted = await db
          .insert(schema.orders)
          .values({
            orderCode,
            userId: user.id,
            serviceId: service.id,
            serviceSlug: service.slug,
            serviceName: service.name,
            platform: service.platform,
            targetUrl: args.targetUrl,
            quantity: args.quantity,
            pricePer1000: service.pricePer1000,
            totalPrice,
            status: payFromBalance ? "payment_success" : "awaiting_payment",
            paymentMethod: payFromBalance ? "balance" : args.paymentChoice,
            paymentAccountName: destination?.accountName ?? "",
            paymentAccountNumber: destination?.accountNumber ?? "",
            paymentBankName: destination?.bankName ?? "",
            paymentQrImage: destination?.qrImage ?? "",
            paymentProof: payFromBalance ? "Saldo pengiklan" : "",
            paymentSubmittedAt: payFromBalance ? now : null,
            paymentVerifiedAt: payFromBalance ? now : null,
            paymentVerifiedBy: null,
            fulfillmentType: "manual",
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        order = inserted[0];
        if (!order) throw new Error("order insert failed");
        if (payFromBalance) {
          await db.insert(schema.orderPayments).values({
            orderId: order.id,
            userId: user.id,
            method: "balance",
            amount: totalPrice,
            proof: "Saldo pengiklan (sudah terverifikasi saat isi saldo)",
            status: "verified",
            verifiedAt: now,
            createdAt: now,
            updatedAt: now,
          });
          await db.insert(schema.advertiserTransactions).values({
            userId: user.id,
            type: "order_charge",
            amount: -totalPrice,
            description: `Pesanan ${orderCode} · ${service.name} × ${args.quantity.toLocaleString("id-ID")}`,
            campaignId: null,
            orderId: order.id,
            createdAt: now,
          });
        }
        await recordOrderHistory(
          db,
          order.id,
          null,
          order.status,
          user.id,
          payFromBalance
            ? "Checkout dibayar dari saldo pengiklan"
            : `Checkout dibuat, menunggu pembayaran ${destination ? paymentDestinationText(destination) : ""} sebesar Rp${totalPrice.toLocaleString("id-ID")}`,
        );
      } catch {
        if (payFromBalance) {
          await db
            .update(schema.users)
            .set({
              advertiserBalance: sql`${schema.users.advertiserBalance} + ${totalPrice}`,
            })
            .where(eq(schema.users.id, user.id));
        }
        if (order) {
          await db.delete(schema.orders).where(eq(schema.orders.id, order.id));
        }
        return fail("Pesanan gagal dibuat, saldo tidak jadi dipotong. Coba lagi.");
      }
      await notifyAdmins(
        db,
        user.id,
        payFromBalance
          ? "Pesanan pengiklan siap ditugaskan ke pekerja"
          : "Pesanan pengiklan baru",
        payFromBalance
          ? `Pesanan ${orderCode} (${service.name} × ${args.quantity.toLocaleString("id-ID")}) dibayar dari saldo pengiklan dan siap ditugaskan ke pekerja di Panel Admin.`
          : `Pesanan ${orderCode} (${service.name} × ${args.quantity.toLocaleString("id-ID")}) dibuat dan menunggu pembayaran pembeli.`,
      );
      await notify(
        db,
        user.id,
        payFromBalance ? "Pembayaran berhasil" : "Pesanan dibuat",
        payFromBalance
          ? `Pesanan ${orderCode} (${service.name} × ${args.quantity.toLocaleString("id-ID")}) dibayar dari saldo pengiklan dan menunggu diproses admin.`
          : `Pesanan ${orderCode} (${service.name} × ${args.quantity.toLocaleString("id-ID")}) menunggu pembayaran Rp${totalPrice.toLocaleString("id-ID")} ke ${destination ? paymentDestinationText(destination) : ""}. Bayar lalu unggah foto bukti pembayaran di halaman Kampanye.`,
      );
      ctx.invalidateQueries();
      return ok(
        payFromBalance
          ? `Pesanan ${orderCode} berhasil dibuat dan dibayar dari saldo pengiklan. Status: Pembayaran Berhasil, menunggu diproses admin.`
          : `Pesanan ${orderCode} berhasil dibuat. Status: Menunggu Pembayaran. Bayar Rp${totalPrice.toLocaleString("id-ID")} ke ${destination ? paymentDestinationText(destination) : ""} lalu unggah foto bukti pembayaran pada pesananmu di bawah.`,
      );
    },
  }),

  submitOrderPayment: defineAction({
    description:
      "Buyer: submits an uploaded photo/screenshot of the manual payment proof for an unpaid order; moves it to awaiting admin verification.",
    request: z.object({
      token: z.string().max(200),
      orderId: z.number().int().positive(),
      method: z.enum(["dana", "ovo", "gopay", "bank", "qris"]),
      // Payment proof is a photo/screenshot upload (data URL, downscaled
      // in the browser) — never a typed reference or link.
      proof: z
        .string()
        .trim()
        .min(100, "Unggah foto/screenshot bukti pembayaran dulu")
        .max(PROOF_IMAGE_MAX_CHARS, "Foto bukti pembayaran terlalu besar. Gunakan screenshot yang lebih kecil."),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (!PROOF_IMAGE_DATA_URL.test(args.proof)) {
        return fail(
          "Bukti pembayaran harus berupa unggahan foto/screenshot pembayaran (PNG, JPG, atau WebP), bukan teks atau tautan.",
        );
      }
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.orderId))
        .limit(1);
      const order = rows[0];
      if (!order || order.userId !== user.id) return fail("Pesanan tidak ditemukan.");
      if (order.status !== "awaiting_payment") {
        return fail(
          `Pesanan ini berstatus ${ORDER_STATUS_LABELS[order.status] ?? order.status}, bukti pembayaran tidak bisa dikirim.`,
        );
      }
      // The destination shown at checkout is fixed for this order: proof
      // must use that method, even if admin later edits/deactivates it.
      // Legacy orders without a snapshot pick a currently active method
      // here and snapshot it now.
      let snapshot = {
        accountName: order.paymentAccountName,
        accountNumber: order.paymentAccountNumber,
        bankName: order.paymentBankName,
        qrImage: order.paymentQrImage,
      };
      // A snapshot is complete only when it carries the full destination
      // the buyer was shown: owner name plus the QR image for QRIS, or
      // owner name plus account number (and bank name for bank) otherwise.
      // An incomplete snapshot falls back to the currently configured
      // method below; if that is unconfigured too, proof is rejected —
      // never accepted with nowhere for the buyer to have transferred.
      const snapshotComplete =
        snapshot.accountName.trim().length > 0 &&
        (args.method === "qris"
          ? Boolean(snapshot.qrImage)
          : snapshot.accountNumber.trim().length > 0 &&
            (args.method !== "bank" || snapshot.bankName.trim().length > 0));
      if (order.paymentMethod && order.paymentMethod !== "balance") {
        if (args.method !== order.paymentMethod) {
          return fail(
            `Pesanan ini memakai metode ${PAYMENT_METHOD_LABELS[order.paymentMethod as PaymentMethodKey] ?? order.paymentMethod.toUpperCase()}. Unggah foto bukti pembayaran untuk metode tersebut.`,
          );
        }
        if (!snapshotComplete) {
          const destination = await usablePaymentMethod(db, args.method);
          if (!destination) {
            return fail(
              `Metode ${PAYMENT_METHOD_LABELS[args.method]} belum aktif. Hubungi admin lewat Support.`,
            );
          }
          snapshot = {
            accountName: destination.accountName,
            accountNumber: destination.accountNumber,
            bankName: destination.bankName,
            qrImage: destination.qrImage,
          };
        }
      } else {
        const destination = await usablePaymentMethod(db, args.method);
        if (!destination) {
          return fail(
            `Metode ${PAYMENT_METHOD_LABELS[args.method]} belum aktif. Pilih metode pembayaran lain.`,
          );
        }
        snapshot = {
          accountName: destination.accountName,
          accountNumber: destination.accountNumber,
          bankName: destination.bankName,
          qrImage: destination.qrImage,
        };
      }
      const now = Date.now();
      // Conditional transition: only an unpaid order can enter verification.
      const transitioned = await db
        .update(schema.orders)
        .set({
          status: "awaiting_verification",
          paymentMethod: args.method,
          paymentAccountName: snapshot.accountName,
          paymentAccountNumber: snapshot.accountNumber,
          paymentBankName: snapshot.bankName,
          paymentQrImage: snapshot.qrImage,
          paymentProof: args.proof,
          paymentSubmittedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.orders.id, order.id),
            eq(schema.orders.status, "awaiting_payment"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pesanan ini sudah tidak menunggu pembayaran.");
      try {
        await db.insert(schema.orderPayments).values({
          orderId: order.id,
          userId: user.id,
          method: args.method,
          amount: order.totalPrice,
          proof: args.proof,
          status: "pending",
          createdAt: now,
          updatedAt: now,
        });
      } catch {
        await db
          .update(schema.orders)
          .set({ status: "awaiting_payment", updatedAt: Date.now() })
          .where(eq(schema.orders.id, order.id));
        return fail("Bukti pembayaran gagal terkirim. Coba lagi.");
      }
      await recordOrderHistory(
        db,
        order.id,
        "awaiting_payment",
        "awaiting_verification",
        user.id,
        `Bukti pembayaran via ${args.method.toUpperCase()} dikirim`,
      );
      const admins = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.role, "admin"));
      for (const admin of admins) {
        if (admin.id === user.id) continue;
        await notify(
          db,
          admin.id,
          "Pembayaran pesanan menunggu verifikasi",
          `Pesanan ${order.orderCode} (${order.serviceName}) Rp${order.totalPrice.toLocaleString("id-ID")} via ${paymentDestinationText({ method: args.method, ...snapshot })} menunggu verifikasi pembayaran.`,
        );
      }
      await notify(
        db,
        user.id,
        "Bukti pembayaran terkirim",
        `Pesanan ${order.orderCode} berstatus Menunggu Verifikasi. Pesanan diproses setelah admin memverifikasi pembayaranmu.`,
      );
      ctx.invalidateQueries();
      return ok(
        `Bukti pembayaran pesanan ${order.orderCode} terkirim. Status: Menunggu Verifikasi admin.`,
      );
    },
  }),

  adminVerifyOrderPayment: defineAction({
    description:
      "Admin: verifies or rejects a manual order payment; only a verified payment lets the order be processed.",
    request: z.object({
      token: z.string().max(200),
      orderId: z.number().int().positive(),
      approve: z.boolean(),
      note: z.string().trim().max(500).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa memverifikasi pembayaran.");
      }
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.orderId))
        .limit(1);
      const order = rows[0];
      if (!order) return fail("Pesanan tidak ditemukan.");
      if (order.status !== "awaiting_verification") {
        return fail(
          `Pesanan ini berstatus ${ORDER_STATUS_LABELS[order.status] ?? order.status}, tidak ada pembayaran yang menunggu verifikasi.`,
        );
      }
      const now = Date.now();
      if (args.approve) {
        const transitioned = await db
          .update(schema.orders)
          .set({
            status: "payment_success",
            paymentVerifiedAt: now,
            paymentVerifiedBy: admin.id,
            adminNote: args.note || order.adminNote,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.orders.id, order.id),
              eq(schema.orders.status, "awaiting_verification"),
            ),
          )
          .returning();
        if (!transitioned[0]) return fail("Pembayaran ini sudah diverifikasi sebelumnya.");
        await db
          .update(schema.orderPayments)
          .set({
            status: "verified",
            verifiedBy: admin.id,
            verifiedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(schema.orderPayments.orderId, order.id),
              eq(schema.orderPayments.status, "pending"),
            ),
          );
        await recordOrderHistory(
          db,
          order.id,
          "awaiting_verification",
          "payment_success",
          admin.id,
          args.note || "Pembayaran diverifikasi admin",
        );
        await notify(
          db,
          order.userId,
          "Pembayaran berhasil",
          `Pembayaran pesanan ${order.orderCode} terverifikasi. Pesananmu akan diproses admin.`,
        );
        ctx.invalidateQueries();
        return ok(
          `Pembayaran pesanan ${order.orderCode} terverifikasi. Status: Pembayaran Berhasil. Tugaskan pesanan ini ke pekerja dari Panel Admin agar bisa diklaim dan dikerjakan.`,
        );
      }
      const transitioned = await db
        .update(schema.orders)
        .set({
          status: "awaiting_payment",
          paymentProof: "",
          paymentSubmittedAt: null,
          adminNote: args.note || order.adminNote,
          updatedAt: now,
        })
        .where(
          and(
            eq(schema.orders.id, order.id),
            eq(schema.orders.status, "awaiting_verification"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pembayaran ini sudah ditinjau sebelumnya.");
      await db
        .update(schema.orderPayments)
        .set({ status: "rejected", verifiedBy: admin.id, verifiedAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.orderPayments.orderId, order.id),
            eq(schema.orderPayments.status, "pending"),
          ),
        );
      await recordOrderHistory(
        db,
        order.id,
        "awaiting_verification",
        "awaiting_payment",
        admin.id,
        args.note || "Bukti pembayaran ditolak admin",
      );
      await notify(
        db,
        order.userId,
        "Bukti pembayaran ditolak",
        `Bukti pembayaran pesanan ${order.orderCode} belum valid${args.note ? `: ${args.note}` : ""}. Silakan transfer dan unggah foto bukti yang benar.`,
      );
      ctx.invalidateQueries();
      return ok(
        `Bukti pembayaran pesanan ${order.orderCode} ditolak. Pesanan kembali Menunggu Pembayaran.`,
      );
    },
  }),

  adminAssignOrderToWorkers: defineAction({
    description:
      "Admin: assigns a payment-verified advertiser order to workers by opening it as a claimable task with the order target and quantity; approved worker proofs advance the order to Selesai.",
    request: z.object({
      token: z.string().max(200),
      orderId: z.number().int().positive(),
      rewardPerWorker: z
        .number()
        .int()
        .min(50, "Reward per pekerja minimal Rp50")
        .max(1000000, "Reward per pekerja maksimal Rp1.000.000"),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa menugaskan pesanan ke pekerja.");
      }
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.orderId))
        .limit(1);
      const order = rows[0];
      if (!order) return fail("Pesanan tidak ditemukan.");
      if (!order.paymentVerifiedAt) {
        return fail(
          "Pembayaran pesanan ini belum terverifikasi. Verifikasi pembayaran dulu sebelum menugaskannya ke pekerja.",
        );
      }
      if (order.status !== "payment_success" && order.status !== "processing") {
        return fail(
          `Pesanan berstatus ${ORDER_STATUS_LABELS[order.status] ?? order.status} tidak bisa ditugaskan ke pekerja.`,
        );
      }
      if (!LINKED_PLATFORMS.includes(order.platform as LinkedPlatform)) {
        return fail("Platform pesanan ini tidak didukung untuk tugas pekerja.");
      }
      const existing = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.orderId, order.id))
        .limit(1);
      if (existing[0]) {
        return fail(
          "Pesanan ini sudah ditugaskan ke pekerja. Progresnya mengikuti bukti pekerja yang disetujui sampai Selesai.",
        );
      }
      const svc = SERVICES[order.serviceSlug as ServiceKey];
      const title = svc?.taskTitle ?? `Kerjakan: ${order.serviceName}`;
      const description =
        svc?.taskDescription ??
        `Kerjakan layanan ${order.serviceName} pada tautan tujuan sesuai instruksi, lalu kirim bukti pengerjaanmu.`;
      const policyError = taskPolicyError(title, description);
      if (policyError) return fail(policyError);
      const inserted = await db
        .insert(schema.tasks)
        .values({
          platform: order.platform as LinkedPlatform,
          title,
          description,
          reward: args.rewardPerWorker,
          estMinutes: svc?.estMinutes ?? 2,
          targetUrl: order.targetUrl,
          proofHint: svc?.proofHint ?? "Username akun kamu",
          active: 1,
          popular: 0,
          campaignId: null,
          orderId: order.id,
          createdAt: Date.now(),
        })
        .returning();
      if (!inserted[0]) return fail("Penugasan gagal dibuat, coba lagi.");
      const now = Date.now();
      if (order.status === "payment_success") {
        await db
          .update(schema.orders)
          .set({ status: "processing", updatedAt: now })
          .where(
            and(eq(schema.orders.id, order.id), eq(schema.orders.status, "payment_success")),
          );
        await recordOrderHistory(
          db,
          order.id,
          "payment_success",
          "processing",
          admin.id,
          `Pesanan ditugaskan ke pekerja (target ${order.quantity.toLocaleString("id-ID")}, reward Rp${args.rewardPerWorker.toLocaleString("id-ID")} per pekerja)`,
        );
      } else {
        await recordOrderHistory(
          db,
          order.id,
          order.status,
          order.status,
          admin.id,
          `Pesanan ditugaskan ke pekerja (target ${order.quantity.toLocaleString("id-ID")}, reward Rp${args.rewardPerWorker.toLocaleString("id-ID")} per pekerja)`,
        );
      }
      await notify(
        db,
        order.userId,
        "Pesanan sedang dikerjakan pekerja",
        `Pesanan ${order.orderCode} (${order.serviceName} × ${order.quantity.toLocaleString("id-ID")}) dibuka sebagai tugas untuk pekerja. Status: Sedang Diproses, progres mengikuti pengerjaan pekerja sampai Selesai.`,
      );
      ctx.invalidateQueries();
      return ok(
        `Pesanan ${order.orderCode} ditugaskan ke pekerja sebagai tugas "${title}" (target ${order.quantity.toLocaleString("id-ID")}, reward Rp${args.rewardPerWorker.toLocaleString("id-ID")} per pekerja). Pekerja bisa mengklaimnya di Daftar Tugas; status pesanan mengikuti progres sampai Selesai.`,
      );
    },
  }),

  adminUpdateOrderStatus: defineAction({
    description:
      "Admin: moves a paid order to Sedang Diproses, Selesai, or Gagal (unpaid orders can only be marked Gagal).",
    request: z.object({
      token: z.string().max(200),
      orderId: z.number().int().positive(),
      status: z.enum(["processing", "completed", "failed"]),
      note: z.string().trim().max(500).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa mengubah status pesanan.");
      }
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.orderId))
        .limit(1);
      const order = rows[0];
      if (!order) return fail("Pesanan tidak ditemukan.");
      // An order is only processed after its payment is verified; unpaid
      // orders can merely be closed as Gagal.
      const allowed: Record<string, string[]> = {
        awaiting_payment: ["failed"],
        awaiting_verification: ["failed"],
        payment_success: ["processing", "completed", "failed"],
        processing: ["completed", "failed"],
        completed: [],
        failed: [],
        refunded: [],
      };
      if (!(allowed[order.status] ?? []).includes(args.status)) {
        return fail(
          order.status === "awaiting_payment" || order.status === "awaiting_verification"
            ? `Pesanan ${order.orderCode} belum dibayar terverifikasi, jadi belum bisa diproses. Verifikasi pembayaran dulu.`
            : `Pesanan berstatus ${ORDER_STATUS_LABELS[order.status] ?? order.status} tidak bisa diubah ke ${ORDER_STATUS_LABELS[args.status]}.`,
        );
      }
      const now = Date.now();
      const transitioned = await db
        .update(schema.orders)
        .set({
          status: args.status,
          adminNote: args.note || order.adminNote,
          completedAt: args.status === "completed" ? now : order.completedAt,
          updatedAt: now,
        })
        .where(
          and(eq(schema.orders.id, order.id), eq(schema.orders.status, order.status)),
        )
        .returning();
      if (!transitioned[0]) return fail("Status pesanan sudah berubah. Muat ulang halaman.");
      if (args.status === "completed" || args.status === "failed") {
        // Close the worker task assigned from this order, if any.
        await db
          .update(schema.tasks)
          .set({ active: 0 })
          .where(eq(schema.tasks.orderId, order.id));
      }
      if (args.status === "failed" && order.status === "awaiting_verification") {
        await db
          .update(schema.orderPayments)
          .set({ status: "rejected", verifiedBy: admin.id, verifiedAt: now, updatedAt: now })
          .where(
            and(
              eq(schema.orderPayments.orderId, order.id),
              eq(schema.orderPayments.status, "pending"),
            ),
          );
      }
      await recordOrderHistory(
        db,
        order.id,
        order.status,
        args.status,
        admin.id,
        args.note,
      );
      await notify(
        db,
        order.userId,
        `Pesanan ${ORDER_STATUS_LABELS[args.status]}`,
        `Pesanan ${order.orderCode} (${order.serviceName} × ${order.quantity.toLocaleString("id-ID")}) sekarang berstatus ${ORDER_STATUS_LABELS[args.status]}.${args.note ? ` Catatan admin: ${args.note}` : ""}`,
      );
      ctx.invalidateQueries();
      return ok(
        `Pesanan ${order.orderCode} ditandai ${ORDER_STATUS_LABELS[args.status]}.`,
      );
    },
  }),

  adminRefundOrder: defineAction({
    description:
      "Admin: manually refunds a verified-payment order to advertiser balance or records an external manual transfer refund.",
    request: z.object({
      token: z.string().max(200),
      orderId: z.number().int().positive(),
      amount: z
        .number()
        .int()
        .min(1, "Nominal refund minimal Rp1")
        .max(1000000000, "Nominal refund terlalu besar"),
      refundMethod: z.enum(["balance", "manual_transfer"]),
      note: z.string().trim().max(500).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa melakukan refund.");
      }
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.orderId))
        .limit(1);
      const order = rows[0];
      if (!order) return fail("Pesanan tidak ditemukan.");
      if (!order.paymentVerifiedAt) {
        return fail(
          "Pembayaran pesanan ini belum terverifikasi, jadi tidak ada dana yang bisa di-refund.",
        );
      }
      const eligible = ["payment_success", "processing", "completed", "failed"];
      if (!eligible.includes(order.status)) {
        return fail(
          `Pesanan berstatus ${ORDER_STATUS_LABELS[order.status] ?? order.status} tidak bisa di-refund.`,
        );
      }
      const maxRefund = order.totalPrice - order.refundAmount;
      if (args.amount > maxRefund) {
        return fail(
          `Nominal refund melebihi total pembayaran pesanan (maksimal Rp${maxRefund.toLocaleString("id-ID")}).`,
        );
      }
      const now = Date.now();
      // Conditional transition: only the first refund goes through.
      const transitioned = await db
        .update(schema.orders)
        .set({
          status: "refunded",
          refundAmount: args.amount,
          refundMethod: args.refundMethod,
          refundNote: args.note,
          refundedAt: now,
          updatedAt: now,
        })
        .where(
          and(eq(schema.orders.id, order.id), eq(schema.orders.status, order.status)),
        )
        .returning();
      if (!transitioned[0]) return fail("Pesanan ini sudah di-refund sebelumnya.");
      await db
        .update(schema.tasks)
        .set({ active: 0 })
        .where(eq(schema.tasks.orderId, order.id));
      if (args.refundMethod === "balance") {
        await creditAdvertiser(
          db,
          order.userId,
          args.amount,
          "order_refund",
          `Refund pesanan ${order.orderCode} · ${order.serviceName}`,
          null,
          order.id,
        );
      }
      await recordOrderHistory(
        db,
        order.id,
        order.status,
        "refunded",
        admin.id,
        args.note ||
          `Refund Rp${args.amount.toLocaleString("id-ID")} via ${
            args.refundMethod === "balance" ? "saldo pengiklan" : "transfer manual"
          }`,
      );
      await notify(
        db,
        order.userId,
        "Pesanan di-refund",
        args.refundMethod === "balance"
          ? `Refund Rp${args.amount.toLocaleString("id-ID")} untuk pesanan ${order.orderCode} masuk ke saldo pengiklan kamu.`
          : `Refund Rp${args.amount.toLocaleString("id-ID")} untuk pesanan ${order.orderCode} dikirim manual oleh admin.${args.note ? ` Catatan: ${args.note}` : ""}`,
      );
      ctx.invalidateQueries();
      return ok(
        args.refundMethod === "balance"
          ? `Refund Rp${args.amount.toLocaleString("id-ID")} untuk pesanan ${order.orderCode} masuk ke saldo pengiklan pengguna.`
          : `Pesanan ${order.orderCode} ditandai Refund (transfer manual di luar sistem). Pastikan dana sudah dikirim ke pengguna.`,
      );
    },
  }),

  adminCreateService: defineAction({
    description: "Admin: adds a manual-order service with its price per 1,000 units.",
    request: z.object({
      token: z.string().max(200),
      platform: z.enum(["instagram", "tiktok", "youtube", "telegram"]),
      name: z.string().trim().min(3, "Nama layanan minimal 3 karakter").max(80),
      description: z.string().trim().max(500).default(""),
      pricePer1000: z
        .number()
        .int()
        .min(1000, "Harga per 1.000 minimal Rp1.000")
        .max(100000000, "Harga per 1.000 maksimal Rp100.000.000"),
      minQuantity: z.number().int().min(1, "Jumlah minimal minimal 1").max(MAX_ORDER_QUANTITY),
      maxQuantity: z
        .number()
        .int()
        .min(1)
        .max(MAX_ORDER_QUANTITY, "Jumlah maksimal paling tinggi 10.000 karena pemenuhan manual"),
      targetHint: z.string().trim().max(200).default(""),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa menambah layanan.");
      }
      if (args.maxQuantity < args.minQuantity) {
        return fail("Jumlah maksimal harus lebih besar atau sama dengan jumlah minimal.");
      }
      await ensureServices(db);
      const baseSlug =
        `${args.platform}-${args.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")}`.slice(0, 60) || `${args.platform}-layanan`;
      let slug = baseSlug;
      for (let i = 2; i < 20; i++) {
        const clash = await db
          .select()
          .from(schema.services)
          .where(eq(schema.services.slug, slug))
          .limit(1);
        if (clash.length === 0) break;
        slug = `${baseSlug}-${i}`;
      }
      const all = await db.select().from(schema.services);
      const now = Date.now();
      await db.insert(schema.services).values({
        slug,
        platform: args.platform,
        name: args.name,
        description: args.description,
        pricePer1000: args.pricePer1000,
        minQuantity: args.minQuantity,
        maxQuantity: args.maxQuantity,
        targetHint: args.targetHint,
        active: 1,
        sortOrder: all.length + 1,
        fulfillmentType: "manual",
        createdAt: now,
        updatedAt: now,
      });
      ctx.invalidateQueries();
      return ok(
        `Layanan ${args.name} ditambahkan dengan harga Rp${args.pricePer1000.toLocaleString("id-ID")} per 1.000.`,
      );
    },
  }),

  adminUpdateService: defineAction({
    description:
      "Admin: edits a manual-order service (name, description, price per 1,000, quantity limits, active flag).",
    request: z.object({
      token: z.string().max(200),
      serviceId: z.number().int().positive(),
      name: z.string().trim().min(3, "Nama layanan minimal 3 karakter").max(80),
      description: z.string().trim().max(500).default(""),
      pricePer1000: z
        .number()
        .int()
        .min(1000, "Harga per 1.000 minimal Rp1.000")
        .max(100000000, "Harga per 1.000 maksimal Rp100.000.000"),
      minQuantity: z.number().int().min(1, "Jumlah minimal minimal 1").max(MAX_ORDER_QUANTITY),
      maxQuantity: z
        .number()
        .int()
        .min(1)
        .max(MAX_ORDER_QUANTITY, "Jumlah maksimal paling tinggi 10.000 karena pemenuhan manual"),
      targetHint: z.string().trim().max(200).default(""),
      active: z.boolean(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa mengatur layanan.");
      }
      if (args.maxQuantity < args.minQuantity) {
        return fail("Jumlah maksimal harus lebih besar atau sama dengan jumlah minimal.");
      }
      const rows = await db
        .select()
        .from(schema.services)
        .where(eq(schema.services.id, args.serviceId))
        .limit(1);
      if (!rows[0]) return fail("Layanan tidak ditemukan.");
      await db
        .update(schema.services)
        .set({
          name: args.name,
          description: args.description,
          pricePer1000: args.pricePer1000,
          minQuantity: args.minQuantity,
          maxQuantity: args.maxQuantity,
          targetHint: args.targetHint,
          active: args.active ? 1 : 0,
          updatedAt: Date.now(),
        })
        .where(eq(schema.services.id, args.serviceId));
      ctx.invalidateQueries();
      return ok(
        `Layanan ${args.name} disimpan. Harga Rp${args.pricePer1000.toLocaleString("id-ID")} per 1.000 berlaku untuk pesanan baru; pesanan yang sudah dibuat tidak berubah.`,
      );
    },
  }),

  adminDeleteService: defineAction({
    description:
      "Admin: deletes a manual-order service, or deactivates it when orders already reference it.",
    request: z.object({
      token: z.string().max(200),
      serviceId: z.number().int().positive(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") {
        return fail("Hanya admin yang bisa menghapus layanan.");
      }
      const rows = await db
        .select()
        .from(schema.services)
        .where(eq(schema.services.id, args.serviceId))
        .limit(1);
      const service = rows[0];
      if (!service) return fail("Layanan tidak ditemukan.");
      const referencing = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.serviceId, service.id))
        .limit(1);
      if (referencing.length > 0) {
        await db
          .update(schema.services)
          .set({ active: 0, updatedAt: Date.now() })
          .where(eq(schema.services.id, service.id));
        ctx.invalidateQueries();
        return ok(
          `Layanan ${service.name} dinonaktifkan (tidak tampil untuk pembeli) karena sudah ada riwayat pesanan yang memakainya.`,
        );
      }
      await db.delete(schema.services).where(eq(schema.services.id, service.id));
      ctx.invalidateQueries();
      return ok(`Layanan ${service.name} dihapus.`);
    },
  }),

  cancelCampaign: defineAction({
    description:
      "Cancels an active campaign (owner or admin) and refunds the unfulfilled part to advertiser balance.",
    request: z.object({
      token: z.string().max(200),
      campaignId: z.number().int().positive(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      const rows = await db
        .select()
        .from(schema.campaigns)
        .where(eq(schema.campaigns.id, args.campaignId))
        .limit(1);
      const campaign = rows[0];
      if (!campaign) return fail("Kampanye tidak ditemukan.");
      if (campaign.userId !== user.id && user.role !== "admin") {
        return fail("Kamu hanya bisa membatalkan kampanyemu sendiri.");
      }
      if (campaign.status !== "active") return fail("Kampanye ini sudah tidak aktif.");
      const taskRows = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.campaignId, campaign.id))
        .limit(1);
      const task = taskRows[0];
      let submittedCount = 0;
      if (task) {
        const completions = await db
          .select()
          .from(schema.completions)
          .where(eq(schema.completions.taskId, task.id));
        submittedCount = completions.filter((c) => c.status === "submitted").length;
      }
      // Units with proof already submitted stay reserved until admin reviews
      // them: approved counts as fulfilled, rejected refunds that unit then.
      const refundUnits = Math.max(
        0,
        campaign.quantity - campaign.fulfilled - submittedCount,
      );
      const refund = refundUnits * campaign.unitPrice;
      // Conditional transition: only the first cancel refunds.
      const transitioned = await db
        .update(schema.campaigns)
        .set({
          status: "cancelled",
          finishedAt: Date.now(),
          refundedAmount: sql`${schema.campaigns.refundedAmount} + ${refund}`,
        })
        .where(
          and(eq(schema.campaigns.id, campaign.id), eq(schema.campaigns.status, "active")),
        )
        .returning();
      if (!transitioned[0]) return fail("Kampanye ini sudah dibatalkan sebelumnya.");
      if (task) {
        await db
          .update(schema.tasks)
          .set({ active: 0 })
          .where(eq(schema.tasks.id, task.id));
        // Started-but-not-submitted work ends with the campaign.
        await db
          .update(schema.completions)
          .set({ status: "rejected", reviewedAt: Date.now() })
          .where(
            and(
              eq(schema.completions.taskId, task.id),
              eq(schema.completions.status, "in_progress"),
            ),
          );
      }
      if (refund > 0) {
        await creditAdvertiser(
          db,
          campaign.userId,
          refund,
          "campaign_refund",
          `Refund kampanye ${SERVICES[campaign.serviceKey as ServiceKey]?.label ?? ""} (${refundUnits.toLocaleString("id-ID")} unit belum terpenuhi)`,
          campaign.id,
        );
      }
      await notify(
        db,
        campaign.userId,
        "Kampanye dibatalkan",
        refund > 0
          ? `Refund Rp${refund.toLocaleString("id-ID")} untuk bagian yang belum terpenuhi masuk ke saldo pengiklan.`
          : "Kampanye dibatalkan. Tidak ada sisa yang perlu dikembalikan.",
      );
      ctx.invalidateQueries();
      return ok(
        refund > 0
          ? `Kampanye dibatalkan. Refund Rp${refund.toLocaleString("id-ID")} masuk ke saldo pengiklan.`
          : "Kampanye dibatalkan.",
      );
    },
  }),

  adminReviewTopup: defineAction({
    description:
      "Admin: approves or rejects a manual advertiser top-up; approval credits advertiser balance once.",
    request: z.object({
      token: z.string().max(200),
      topupId: z.number().int().positive(),
      approve: z.boolean(),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa meninjau isi saldo.");
      const rows = await db
        .select()
        .from(schema.advertiserTopups)
        .where(eq(schema.advertiserTopups.id, args.topupId))
        .limit(1);
      const topup = rows[0];
      if (!topup || topup.status !== "pending") return fail("Pengajuan isi saldo tidak ditemukan.");
      const transitioned = await db
        .update(schema.advertiserTopups)
        .set({
          status: args.approve ? "approved" : "rejected",
          reviewedAt: Date.now(),
        })
        .where(
          and(
            eq(schema.advertiserTopups.id, topup.id),
            eq(schema.advertiserTopups.status, "pending"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pengajuan ini sudah ditinjau sebelumnya.");
      if (args.approve) {
        await creditAdvertiser(
          db,
          topup.userId,
          topup.amount,
          "top_up",
          `Isi saldo pengiklan via ${topup.method.toUpperCase()}`,
          null,
        );
        await notify(
          db,
          topup.userId,
          "Saldo pengiklan bertambah",
          `Rp${topup.amount.toLocaleString("id-ID")} masuk ke saldo pengiklan kamu.`,
        );
        ctx.invalidateQueries();
        return ok("Isi saldo disetujui, saldo pengiklan pengguna bertambah.");
      }
      await notify(
        db,
        topup.userId,
        "Isi saldo ditolak",
        "Bukti transfer isi saldo pengiklan belum valid. Hubungi admin lewat Support bila ini keliru.",
      );
      ctx.invalidateQueries();
      return ok("Isi saldo ditolak.");
    },
  }),

  adminUpdateTopupInstructions: defineAction({
    description:
      "Admin: sets the manual payment instructions (transfer destination) shown for order payments and balance top-ups.",
    request: z.object({
      token: z.string().max(200),
      topupInstructions: z.string().trim().max(1000),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa mengubah pengaturan.");
      const existing = await getSettingsRow(db);
      if (existing) {
        await db
          .update(schema.settings)
          .set({ topupInstructions: args.topupInstructions })
          .where(eq(schema.settings.id, 1));
      } else {
        await db.insert(schema.settings).values({
          id: 1,
          minWithdraw: DEFAULT_MIN_WITHDRAW,
          topupInstructions: args.topupInstructions,
        });
      }
      ctx.invalidateQueries();
      return ok(
        args.topupInstructions
          ? "Petunjuk pembayaran disimpan dan ditampilkan di halaman Kampanye untuk pembayaran pesanan dan isi saldo."
          : "Petunjuk pembayaran dikosongkan.",
      );
    },
  }),

  adminCloseTicket: defineAction({
    description: "Admin: closes a support ticket so no further replies can be added.",
    request: z.object({ token: z.string().max(200), ticketId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa menutup tiket.");
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId))
        .limit(1);
      const ticket = rows[0];
      if (!ticket) return fail("Tiket tidak ditemukan.");
      if (ticket.status === "closed") return fail("Tiket ini sudah ditutup.");
      await db
        .update(schema.tickets)
        .set({ status: "closed", updatedAt: Date.now() })
        .where(eq(schema.tickets.id, args.ticketId));
      if (ticket.userId !== null && ticket.userId !== admin.id) {
        await notify(
          db,
          ticket.userId,
          "Tiket dukungan ditutup",
          `Tiket “${ticket.subject}” ditutup admin. Buat tiket baru bila masih perlu bantuan.`,
        );
      }
      ctx.invalidateQueries();
      return ok("Tiket ditutup.");
    },
  }),

  adminReopenTicket: defineAction({
    description: "Admin: reopens a closed support ticket so the conversation can continue.",
    request: z.object({ token: z.string().max(200), ticketId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa membuka tiket.");
      const rows = await db
        .select()
        .from(schema.tickets)
        .where(eq(schema.tickets.id, args.ticketId))
        .limit(1);
      const ticket = rows[0];
      if (!ticket) return fail("Tiket tidak ditemukan.");
      if (ticket.status !== "closed") return fail("Tiket ini belum ditutup.");
      await db
        .update(schema.tickets)
        .set({ status: "open", updatedAt: Date.now() })
        .where(eq(schema.tickets.id, args.ticketId));
      ctx.invalidateQueries();
      return ok("Tiket dibuka kembali.");
    },
  }),
} satisfies ActionsModule;
