import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  role: text("role", { enum: ["user", "admin"] }).notNull().default("user"),
  referralCode: text("referral_code").notNull().unique(),
  referredBy: integer("referred_by"),
  balance: integer("balance").notNull().default(0),
  totalEarned: integer("total_earned").notNull().default(0),
  xp: integer("xp").notNull().default(0),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  referralBonusPaid: integer("referral_bonus_paid").notNull().default(0),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: integer("locked_until").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: integer("user_id").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  platform: text("platform", {
    enum: ["instagram", "tiktok", "youtube", "telegram"],
  }).notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  reward: integer("reward").notNull(),
  estMinutes: integer("est_minutes").notNull().default(2),
  targetUrl: text("target_url").notNull().default(""),
  proofHint: text("proof_hint").notNull().default(""),
  active: integer("active").notNull().default(1),
  popular: integer("popular").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const completions = sqliteTable("completions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  taskId: integer("task_id").notNull(),
  status: text("status", {
    enum: ["in_progress", "submitted", "approved", "rejected"],
  })
    .notNull()
    .default("in_progress"),
  proof: text("proof").notNull().default(""),
  reward: integer("reward").notNull(),
  createdAt: integer("created_at").notNull(),
  submittedAt: integer("submitted_at"),
  reviewedAt: integer("reviewed_at"),
});

export const transactions = sqliteTable("transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  type: text("type", { enum: ["reward", "withdraw", "referral", "refund"] }).notNull(),
  amount: integer("amount").notNull(),
  description: text("description").notNull(),
  status: text("status", { enum: ["completed", "pending", "processing", "rejected"] })
    .notNull()
    .default("completed"),
  createdAt: integer("created_at").notNull(),
});

export const withdrawals = sqliteTable("withdrawals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  amount: integer("amount").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank"] }).notNull(),
  accountName: text("account_name").notNull(),
  accountNumber: text("account_number").notNull(),
  status: text("status", { enum: ["pending", "processing", "completed", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: integer("created_at").notNull(),
  reviewedAt: integer("reviewed_at"),
});

export const notifications = sqliteTable("notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  isRead: integer("is_read").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const tickets = sqliteTable("tickets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id"),
  name: text("name").notNull(),
  email: text("email").notNull(),
  subject: text("subject").notNull(),
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "answered", "closed"] })
    .notNull()
    .default("open"),
  createdAt: integer("created_at").notNull(),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  minWithdraw: integer("min_withdraw").notNull().default(10000),
  // Public base URL of the deployed site (e.g. https://socialboost.example.com),
  // set by admin once hosting/domain exist. Empty = not deployed publicly yet;
  // referral links are only built from this value, never guessed.
  publicBaseUrl: text("public_base_url").notNull().default(""),
  // Support contact email shown on Support page/footer only when admin fills it.
  supportEmail: text("support_email").notNull().default(""),
});
