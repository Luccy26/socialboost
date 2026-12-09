import { defineAction, z, type ActionsModule, type SpaceDb } from "@hatch/space-sdk";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import * as schema from "./schema";

const DEFAULT_MIN_WITHDRAW = 10000;
const REFERRAL_BONUS = 500;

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
  return row?.minWithdraw ?? DEFAULT_MIN_WITHDRAW;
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

const userOut = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  role: z.string(),
  status: z.string(),
  referralCode: z.string(),
  balance: z.number(),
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
    referralCode: u.referralCode,
    balance: u.balance,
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
  createdAt: z.number(),
});

function toTaskOut(t: typeof schema.tasks.$inferSelect) {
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
    createdAt: t.createdAt,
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
    description: "Seeds the starter SocialBoost task catalog once, only when no tasks exist yet.",
    request: z.object({}),
    response: z.object({ seeded: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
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
      }),
      tasks: z.array(taskOut),
      user: userOut.nullable(),
      completions: z.array(
        z.object({
          id: z.number(),
          taskId: z.number(),
          status: z.string(),
          proof: z.string(),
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
          createdAt: z.number(),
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
      tickets: z.array(
        z.object({
          id: z.number(),
          subject: z.string(),
          message: z.string(),
          status: z.string(),
          createdAt: z.number(),
        }),
      ),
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
              balance: z.number(),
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
              userName: z.string(),
              userEmail: z.string(),
              taskTitle: z.string(),
              platform: z.string(),
              proof: z.string(),
              reward: z.number(),
              submittedAt: z.number().nullable(),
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
              createdAt: z.number(),
            }),
          ),
          openTickets: z.array(
            z.object({
              id: z.number(),
              name: z.string(),
              email: z.string(),
              subject: z.string(),
              message: z.string(),
              createdAt: z.number(),
            }),
          ),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const allTasks = await db.select().from(schema.tasks).orderBy(desc(schema.tasks.popular), desc(schema.tasks.reward));
      const tasks = allTasks.filter((t) => t.active === 1).map(toTaskOut);
      const settingsRow = await getSettingsRow(db);
      const settings = {
        minWithdraw: settingsRow?.minWithdraw ?? DEFAULT_MIN_WITHDRAW,
        referralBonus: REFERRAL_BONUS,
        publicBaseUrl: settingsRow?.publicBaseUrl ?? "",
        supportEmail: settingsRow?.supportEmail ?? "",
      };
      const user = await authUser(db, args.token);
      if (!user) {
        return {
          settings,
          tasks,
          user: null,
          completions: [],
          transactions: [],
          withdrawals: [],
          notifications: [],
          referrals: [],
          tickets: [],
          admin: null,
        };
      }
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
        .orderBy(desc(schema.tickets.id));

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
        const openTickets = await db
          .select()
          .from(schema.tickets)
          .where(eq(schema.tickets.status, "open"))
          .orderBy(desc(schema.tickets.id));
        admin = {
          totalUsers: allUsers.length,
          totalTasks: allTasks.length,
          activeTasks: allTasks.filter((t) => t.active === 1).length,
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
              balance: u.balance,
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
          allTasks: allTasks.map(toTaskOut),
          submissions: submitted.map((c) => ({
            id: c.id,
            userName: userById.get(c.userId)?.name ?? "-",
            userEmail: userById.get(c.userId)?.email ?? "-",
            taskTitle: taskById.get(c.taskId)?.title ?? "-",
            platform: taskById.get(c.taskId)?.platform ?? "-",
            proof: c.proof,
            reward: c.reward,
            submittedAt: c.submittedAt,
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
            createdAt: w.createdAt,
          })),
          openTickets: openTickets.map((t) => ({
            id: t.id,
            name: t.name,
            email: t.email,
            subject: t.subject,
            message: t.message,
            createdAt: t.createdAt,
          })),
        };
      }

      return {
        settings,
        tasks,
        user: toUserOut(user),
        completions: completions.map((c) => ({
          id: c.id,
          taskId: c.taskId,
          status: c.status,
          proof: c.proof,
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
          createdAt: w.createdAt,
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
        tickets: ticketRows.map((t) => ({
          id: t.id,
          subject: t.subject,
          message: t.message,
          status: t.status,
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
      const token = randomToken();
      await db.insert(schema.sessions).values({ token, userId: user.id, createdAt: Date.now() });
      await notify(
        db,
        user.id,
        "Selamat datang di SocialBoost",
        "Akun kamu aktif. Pilih tugas pertamamu dan kumpulkan reward.",
      );
      if (referredBy) {
        await notify(db, referredBy, "Referral baru", `${args.name} bergabung memakai kode referral kamu.`);
      }
      ctx.invalidateQueries();
      return ok("Akun berhasil dibuat. Selamat datang di SocialBoost!", token, toUserOut(user));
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

  startTask: defineAction({
    description: "Starts a task for the signed-in user.",
    request: z.object({ token: z.string().max(200), taskId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      if (!user) return fail("Sesi berakhir. Silakan masuk lagi.");
      if (user.status === "suspended") return fail("Akun kamu dinonaktifkan admin.");
      const taskRows = await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.taskId)).limit(1);
      const task = taskRows[0];
      if (!task || task.active !== 1) return fail("Tugas tidak tersedia.");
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
      try {
        await db.insert(schema.completions).values({
          userId: user.id,
          taskId: task.id,
          status: "in_progress",
          proof: "",
          reward: task.reward,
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
      const completion = rows[0];
      if (!completion || completion.userId !== user.id) return fail("Tugas tidak ditemukan.");
      if (completion.status !== "in_progress") return fail("Tugas ini sudah dikirim atau selesai.");
      // Conditional transition: a user can only move their own in-progress
      // task to "submitted" (Pending). "approved" is reachable solely through
      // adminReviewSubmission, so status can never be forged from here.
      const transitioned = await db
        .update(schema.completions)
        .set({ status: "submitted", proof: args.proof, submittedAt: Date.now() })
        .where(
          and(
            eq(schema.completions.id, completion.id),
            eq(schema.completions.userId, user.id),
            eq(schema.completions.status, "in_progress"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Tugas ini sudah dikirim atau selesai.");
      await notify(db, user.id, "Bukti terkirim", "Bukti tugas kamu sedang ditinjau admin.");
      ctx.invalidateQueries();
      return ok("Bukti terkirim. Reward masuk setelah admin menyetujui.");
    },
  }),

  requestWithdraw: defineAction({
    description: "Requests a balance withdrawal to DANA, OVO, GoPay, or bank.",
    request: z.object({
      token: z.string().max(200),
      amount: z.number().int().min(1000, "Jumlah penarikan tidak valid").max(100000000),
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
    description: "Sends a support message to the SocialBoost admin.",
    request: z.object({
      token: z.string().max(200).default(""),
      name: z.string().trim().min(2, "Nama wajib diisi").max(60),
      email: z.string().trim().email("Format email tidak valid").max(120),
      subject: z.string().trim().min(3, "Subjek wajib diisi").max(120),
      message: z.string().trim().min(10, "Pesan minimal 10 karakter").max(2000),
    }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const user = await authUser(db, args.token);
      await db.insert(schema.tickets).values({
        userId: user?.id ?? null,
        name: args.name,
        email: args.email.toLowerCase(),
        subject: args.subject,
        message: args.message,
        status: "open",
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return ok("Pesan terkirim. Admin akan membalas lewat email kamu.");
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
        .min(1000, "Minimum withdraw paling rendah Rp1.000")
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

  adminManageUser: defineAction({
    description: "Admin: changes a user's role or suspends/reactivates their account.",
    request: z.object({
      token: z.string().max(200),
      userId: z.number().int().positive(),
      role: z.enum(["user", "admin"]).optional(),
      status: z.enum(["active", "suspended"]).optional(),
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
        })
        .where(eq(schema.users.id, target.id));
      if (args.status === "suspended") {
        await db.delete(schema.sessions).where(eq(schema.sessions.userId, target.id));
      }
      await notify(
        db,
        target.id,
        "Akun diperbarui admin",
        args.status === "suspended"
          ? "Akun kamu dinonaktifkan admin. Hubungi support untuk bantuan."
          : args.status === "active"
            ? "Akun kamu diaktifkan kembali oleh admin."
            : `Peran akun kamu diubah menjadi ${args.role === "admin" ? "admin" : "pengguna"}.`,
      );
      ctx.invalidateQueries();
      return ok(`Pengguna ${target.name} diperbarui.`);
    },
  }),

  adminReviewSubmission: defineAction({
    description: "Admin: approves or rejects a submitted task proof; approval credits the reward once.",
    request: z.object({
      token: z.string().max(200),
      completionId: z.number().int().positive(),
      approve: z.boolean(),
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
      const taskTitle = taskRows[0]?.title ?? "Tugas";

      // Conditional transition: only the first review wins, so a reward can
      // never be credited twice for the same submission.
      const transitioned = await db
        .update(schema.completions)
        .set({ status: args.approve ? "approved" : "rejected", reviewedAt: Date.now() })
        .where(
          and(
            eq(schema.completions.id, completion.id),
            eq(schema.completions.status, "submitted"),
          ),
        )
        .returning();
      if (!transitioned[0]) return fail("Pengajuan ini sudah ditinjau sebelumnya.");

      if (!args.approve) {
        await notify(
          db,
          owner.id,
          "Bukti ditolak",
          `Bukti untuk "${taskTitle}" belum valid. Kamu bisa mengerjakan ulang tugasnya.`,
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
      "Admin: moves a withdrawal to Processing, Completed (after manual payout), or Rejected (refunds balance).",
    request: z.object({
      token: z.string().max(200),
      withdrawalId: z.number().int().positive(),
      decision: z.enum(["processing", "completed", "rejected"]),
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
      if (!withdrawal || (withdrawal.status !== "pending" && withdrawal.status !== "processing")) {
        return fail("Penarikan tidak ditemukan atau sudah selesai diproses.");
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
          `Rp${withdrawal.amount.toLocaleString("id-ID")} sudah dikirim ke ${withdrawal.method.toUpperCase()} ${withdrawal.accountNumber}.`,
        );
        ctx.invalidateQueries();
        return ok("Penarikan ditandai Completed. Pastikan dana sudah dikirim manual.");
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

  adminCloseTicket: defineAction({
    description: "Admin: marks a support ticket as answered/closed.",
    request: z.object({ token: z.string().max(200), ticketId: z.number().int().positive() }),
    response: resultOut,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const admin = await authUser(db, args.token);
      if (!admin || admin.role !== "admin") return fail("Hanya admin yang bisa menutup tiket.");
      await db
        .update(schema.tickets)
        .set({ status: "answered" })
        .where(eq(schema.tickets.id, args.ticketId));
      ctx.invalidateQueries();
      return ok("Tiket ditandai sudah dibalas.");
    },
  }),
} satisfies ActionsModule;
