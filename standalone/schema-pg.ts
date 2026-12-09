// Postgres version of server/src/schema.ts for the Render deployment.
// Table and column names are identical; only the dialect differs.
// Timestamps are epoch milliseconds and money is whole rupiah, so both use
// bigint in "number" mode (JS number, exact well past any realistic value).
import { bigint, integer, pgTable, serial, text } from "drizzle-orm/pg-core";

const money = (name: string) => bigint(name, { mode: "number" });
const epochMs = (name: string) => bigint(name, { mode: "number" });

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  referralCode: text("referral_code").notNull().unique(),
  referredBy: integer("referred_by"),
  balance: money("balance").notNull().default(0),
  totalEarned: money("total_earned").notNull().default(0),
  xp: integer("xp").notNull().default(0),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  referralBonusPaid: integer("referral_bonus_paid").notNull().default(0),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: epochMs("locked_until").notNull().default(0),
  createdAt: epochMs("created_at").notNull(),
});

export const sessions = pgTable("sessions", {
  token: text("token").primaryKey(),
  userId: integer("user_id").notNull(),
  createdAt: epochMs("created_at").notNull(),
});

export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  platform: text("platform", {
    enum: ["instagram", "tiktok", "youtube", "telegram"],
  }).notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  reward: money("reward").notNull(),
  estMinutes: integer("est_minutes").notNull().default(2),
  targetUrl: text("target_url").notNull().default(""),
  proofHint: text("proof_hint").notNull().default(""),
  active: integer("active").notNull().default(1),
  popular: integer("popular").notNull().default(0),
  createdAt: epochMs("created_at").notNull(),
});

export const completions = pgTable("completions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  taskId: integer("task_id").notNull(),
  status: text("status", {
    enum: ["in_progress", "submitted", "approved", "rejected"],
  })
    .notNull()
    .default("in_progress"),
  proof: text("proof").notNull().default(""),
  reward: money("reward").notNull(),
  createdAt: epochMs("created_at").notNull(),
  submittedAt: epochMs("submitted_at"),
  reviewedAt: epochMs("reviewed_at"),
});

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  type: text("type", { enum: ["reward", "withdraw", "referral", "refund"] }).notNull(),
  amount: money("amount").notNull(),
  description: text("description").notNull(),
  status: text("status", { enum: ["completed", "pending", "processing", "rejected"] })
    .notNull()
    .default("completed"),
  createdAt: epochMs("created_at").notNull(),
});

export const withdrawals = pgTable("withdrawals", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  amount: money("amount").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank"] }).notNull(),
  accountName: text("account_name").notNull(),
  accountNumber: text("account_number").notNull(),
  status: text("status", { enum: ["pending", "processing", "completed", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: epochMs("created_at").notNull(),
  reviewedAt: epochMs("reviewed_at"),
});

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  isRead: integer("is_read").notNull().default(0),
  createdAt: epochMs("created_at").notNull(),
});

export const tickets = pgTable("tickets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id"),
  name: text("name").notNull(),
  email: text("email").notNull(),
  subject: text("subject").notNull(),
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "answered", "closed"] })
    .notNull()
    .default("open"),
  createdAt: epochMs("created_at").notNull(),
});

export const settings = pgTable("settings", {
  id: integer("id").primaryKey(),
  minWithdraw: money("min_withdraw").notNull().default(10000),
  publicBaseUrl: text("public_base_url").notNull().default(""),
  supportEmail: text("support_email").notNull().default(""),
});
