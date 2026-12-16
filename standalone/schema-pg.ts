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
  advertiserBalance: money("advertiser_balance").notNull().default(0),
  totalEarned: money("total_earned").notNull().default(0),
  xp: integer("xp").notNull().default(0),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  // Mirrors server/src/schema.ts: Brevo email verification + manual fallback.
  emailVerified: integer("email_verified").notNull().default(0),
  emailVerifyTokenHash: text("email_verify_token_hash").notNull().default(""),
  emailVerifyExpiresAt: epochMs("email_verify_expires_at").notNull().default(0),
  emailVerifySentAt: epochMs("email_verify_sent_at").notNull().default(0),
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
    enum: ["instagram", "tiktok", "youtube", "telegram", "website"],
  }).notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  reward: money("reward").notNull(),
  estMinutes: integer("est_minutes").notNull().default(2),
  targetUrl: text("target_url").notNull().default(""),
  proofHint: text("proof_hint").notNull().default(""),
  active: integer("active").notNull().default(1),
  popular: integer("popular").notNull().default(0),
  // Admin-set worker quota (0 = unlimited); mirrors server/src/schema.ts.
  quota: integer("quota").notNull().default(0),
  campaignId: integer("campaign_id"),
  orderId: integer("order_id"),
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
  // Snapshot of the approved linked account used for this task; mirrors
  // server/src/schema.ts.
  linkedAccountId: integer("linked_account_id"),
  linkedUsername: text("linked_username").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  createdAt: epochMs("created_at").notNull(),
  submittedAt: epochMs("submitted_at"),
  reviewedAt: epochMs("reviewed_at"),
});

// Worker linked social accounts (one approved account per platform is
// required before starting tasks there). Mirrors server/src/schema.ts.
export const linkedAccounts = pgTable("linked_accounts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  platform: text("platform", {
    enum: ["instagram", "tiktok", "youtube", "telegram"],
  }).notNull(),
  username: text("username").notNull(),
  proofImage: text("proof_image").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] })
    .notNull()
    .default("pending"),
  adminNote: text("admin_note").notNull().default(""),
  createdAt: epochMs("created_at").notNull(),
  reviewedAt: epochMs("reviewed_at"),
  reviewedBy: integer("reviewed_by"),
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
  transferProof: text("transfer_proof").notNull().default(""),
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
  category: text("category", {
    enum: ["akun", "tugas", "saldo", "pengiklan", "pembayaran", "lainnya"],
  })
    .notNull()
    .default("lainnya"),
  subject: text("subject").notNull(),
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "answered", "closed"] })
    .notNull()
    .default("open"),
  createdAt: epochMs("created_at").notNull(),
  updatedAt: epochMs("updated_at").notNull().default(0),
});

export const ticketMessages = pgTable("ticket_messages", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull(),
  senderUserId: integer("sender_user_id"),
  senderRole: text("sender_role", { enum: ["user", "admin"] })
    .notNull()
    .default("user"),
  senderName: text("sender_name").notNull().default(""),
  body: text("body").notNull(),
  createdAt: epochMs("created_at").notNull(),
});

export const settings = pgTable("settings", {
  id: integer("id").primaryKey(),
  minWithdraw: money("min_withdraw").notNull().default(10000),
  publicBaseUrl: text("public_base_url").notNull().default(""),
  supportEmail: text("support_email").notNull().default(""),
  supportTelegramUrl: text("support_telegram_url")
    .notNull()
    .default("https://t.me/socialboostind"),
  supportTelegramSeeded: integer("support_telegram_seeded").notNull().default(0),
  topupInstructions: text("topup_instructions").notNull().default(""),
  servicesSeeded: integer("services_seeded").notNull().default(0),
  emailVerificationSeeded: integer("email_verification_seeded").notNull().default(0),
});

export const campaignServices = pgTable("campaign_services", {
  serviceKey: text("service_key").primaryKey(),
  pricePer1000: money("price_per_1000").notNull(),
  updatedAt: epochMs("updated_at").notNull(),
});

export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  serviceKey: text("service_key").notNull(),
  platform: text("platform").notNull(),
  targetUrl: text("target_url").notNull(),
  quantity: integer("quantity").notNull(),
  fulfilled: integer("fulfilled").notNull().default(0),
  pricePer1000: money("price_per_1000").notNull(),
  unitPrice: money("unit_price").notNull(),
  rewardPerUnit: money("reward_per_unit").notNull(),
  totalCost: money("total_cost").notNull(),
  refundedAmount: money("refunded_amount").notNull().default(0),
  status: text("status", { enum: ["active", "completed", "cancelled"] })
    .notNull()
    .default("active"),
  createdAt: epochMs("created_at").notNull(),
  finishedAt: epochMs("finished_at"),
});

export const advertiserTopups = pgTable("advertiser_topups", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  amount: money("amount").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank", "qris"] }).notNull(),
  accountName: text("account_name").notNull().default(""),
  accountNumber: text("account_number").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  qrImage: text("qr_image").notNull().default(""),
  proof: text("proof").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: epochMs("created_at").notNull(),
  reviewedAt: epochMs("reviewed_at"),
});

export const advertiserTransactions = pgTable("advertiser_transactions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  type: text("type", {
    enum: ["top_up", "campaign_charge", "campaign_refund", "order_charge", "order_refund"],
  }).notNull(),
  amount: money("amount").notNull(),
  description: text("description").notNull(),
  campaignId: integer("campaign_id"),
  orderId: integer("order_id"),
  createdAt: epochMs("created_at").notNull(),
});

// Manual-order services/orders/payments/history. Mirrors server/src/schema.ts;
// provider_* columns stay null while fulfillment is manual.
export const services = pgTable("services", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  platform: text("platform", {
    enum: ["instagram", "tiktok", "youtube", "telegram"],
  }).notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  pricePer1000: money("price_per_1000").notNull(),
  minQuantity: integer("min_quantity").notNull().default(10),
  maxQuantity: integer("max_quantity").notNull().default(10000),
  targetHint: text("target_hint").notNull().default(""),
  active: integer("active").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  fulfillmentType: text("fulfillment_type", { enum: ["manual", "provider"] })
    .notNull()
    .default("manual"),
  providerId: text("provider_id"),
  providerServiceId: text("provider_service_id"),
  providerPricePer1000: money("provider_price_per_1000"),
  createdAt: epochMs("created_at").notNull(),
  updatedAt: epochMs("updated_at").notNull(),
});

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  orderCode: text("order_code").notNull().unique(),
  userId: integer("user_id").notNull(),
  serviceId: integer("service_id"),
  serviceSlug: text("service_slug").notNull(),
  serviceName: text("service_name").notNull(),
  platform: text("platform").notNull(),
  targetUrl: text("target_url").notNull(),
  quantity: integer("quantity").notNull(),
  pricePer1000: money("price_per_1000").notNull(),
  totalPrice: money("total_price").notNull(),
  status: text("status", {
    enum: [
      "awaiting_payment",
      "awaiting_verification",
      "payment_success",
      "processing",
      "completed",
      "failed",
      "refunded",
    ],
  })
    .notNull()
    .default("awaiting_payment"),
  paymentMethod: text("payment_method", {
    enum: ["dana", "ovo", "gopay", "bank", "qris", "balance"],
  }),
  paymentAccountName: text("payment_account_name").notNull().default(""),
  paymentAccountNumber: text("payment_account_number").notNull().default(""),
  paymentBankName: text("payment_bank_name").notNull().default(""),
  paymentQrImage: text("payment_qr_image").notNull().default(""),
  paymentProof: text("payment_proof").notNull().default(""),
  paymentSubmittedAt: epochMs("payment_submitted_at"),
  paymentVerifiedAt: epochMs("payment_verified_at"),
  paymentVerifiedBy: integer("payment_verified_by"),
  adminNote: text("admin_note").notNull().default(""),
  refundAmount: money("refund_amount").notNull().default(0),
  refundMethod: text("refund_method", { enum: ["balance", "manual_transfer"] }),
  refundNote: text("refund_note").notNull().default(""),
  refundedAt: epochMs("refunded_at"),
  fulfillmentType: text("fulfillment_type", { enum: ["manual", "provider"] })
    .notNull()
    .default("manual"),
  providerId: text("provider_id"),
  providerOrderId: text("provider_order_id"),
  providerStatus: text("provider_status"),
  providerCharge: money("provider_charge"),
  startCount: integer("start_count"),
  remains: integer("remains"),
  createdAt: epochMs("created_at").notNull(),
  updatedAt: epochMs("updated_at").notNull(),
  completedAt: epochMs("completed_at"),
});

export const orderPayments = pgTable("order_payments", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  userId: integer("user_id").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank", "qris", "balance"] }).notNull(),
  amount: money("amount").notNull(),
  proof: text("proof").notNull().default(""),
  status: text("status", { enum: ["pending", "verified", "rejected"] })
    .notNull()
    .default("pending"),
  gateway: text("gateway"),
  gatewayReference: text("gateway_reference"),
  verifiedBy: integer("verified_by"),
  verifiedAt: epochMs("verified_at"),
  createdAt: epochMs("created_at").notNull(),
  updatedAt: epochMs("updated_at").notNull(),
});

export const orderStatusHistory = pgTable("order_status_history", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  actorUserId: integer("actor_user_id"),
  note: text("note").notNull().default(""),
  createdAt: epochMs("created_at").notNull(),
});

// Admin payment accounts buyers transfer to (manual payment, no gateway).
// Mirrors server/src/schema.ts; rows exist only once admin saves a method.
export const paymentMethods = pgTable("payment_methods", {
  method: text("method", { enum: ["dana", "gopay", "ovo", "bank", "qris"] }).primaryKey(),
  accountName: text("account_name").notNull().default(""),
  accountNumber: text("account_number").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  qrImage: text("qr_image").notNull().default(""),
  active: integer("active").notNull().default(0),
  updatedAt: epochMs("updated_at").notNull(),
});
