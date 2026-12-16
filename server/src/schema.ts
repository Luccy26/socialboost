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
  // Advertiser balance, kept fully separate from the worker balance above.
  advertiserBalance: integer("advertiser_balance").notNull().default(0),
  totalEarned: integer("total_earned").notNull().default(0),
  xp: integer("xp").notNull().default(0),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  // Email verification: a new account starts unverified (0). When Brevo is
  // configured (BREVO_API_KEY + BREVO_SENDER_EMAIL) registration emails a
  // verification link; only the token's SHA-256 hash + expiry are stored.
  // Without Brevo, an admin verifies manually in Panel Admin (fallback).
  // Unverified accounts cannot start tasks or withdraw. Accounts that
  // existed before this column were grandfathered as verified (migration).
  emailVerified: integer("email_verified").notNull().default(0),
  emailVerifyTokenHash: text("email_verify_token_hash").notNull().default(""),
  emailVerifyExpiresAt: integer("email_verify_expires_at").notNull().default(0),
  emailVerifySentAt: integer("email_verify_sent_at").notNull().default(0),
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
    enum: ["instagram", "tiktok", "youtube", "telegram", "website"],
  }).notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  reward: integer("reward").notNull(),
  estMinutes: integer("est_minutes").notNull().default(2),
  targetUrl: text("target_url").notNull().default(""),
  proofHint: text("proof_hint").notNull().default(""),
  active: integer("active").notNull().default(1),
  popular: integer("popular").notNull().default(0),
  // Admin-set worker quota: max submissions counted in Pending
  // ("submitted") + Approved status. 0 = unlimited (all tasks that
  // existed before this column, and campaign/order tasks, whose quota
  // comes from the campaign/order quantity instead). A rejected
  // submission frees its slot again.
  quota: integer("quota").notNull().default(0),
  // Set when the task was auto-created by an advertiser campaign.
  campaignId: integer("campaign_id"),
  // Set when admin assigned a paid advertiser order to workers as this
  // task; approved completions count toward the order quantity.
  orderId: integer("order_id"),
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
  // Snapshot of the worker's approved linked account for this task's
  // platform, taken when the task is started and refreshed on proof
  // submission, so admin reviews the proof against the exact account the
  // worker was required to use even if they link a different account later.
  // Null/"" only on completions created before linked accounts existed.
  linkedAccountId: integer("linked_account_id"),
  linkedUsername: text("linked_username").notNull().default(""),
  // Admin's note on review, shown to the worker (rejection reason).
  reviewNote: text("review_note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
  submittedAt: integer("submitted_at"),
  reviewedAt: integer("reviewed_at"),
});

// A worker's linked social account for one platform. Workers must link
// (and admin must approve) an account per platform before starting tasks
// on that platform. Each submission is its own row: replacing an account
// creates a new pending row that needs fresh verification, while the
// previously approved row stays usable until the replacement is approved
// (the newest approved row per user+platform is the active one). The
// proof screenshot of the account profile is stored as a data URL
// (downscaled in the browser, size-capped server-side), like the QRIS
// replacement image.
export const linkedAccounts = sqliteTable("linked_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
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
  createdAt: integer("created_at").notNull(),
  reviewedAt: integer("reviewed_at"),
  reviewedBy: integer("reviewed_by"),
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
  // Admin's transfer proof when marking Completed: a screenshot data URL,
  // a proof link, or the transfer reference number. Shown to the user in
  // Withdraw / Riwayat Transaksi. "" on withdrawals completed before this.
  transferProof: text("transfer_proof").notNull().default(""),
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
  category: text("category", {
    enum: ["akun", "tugas", "saldo", "pengiklan", "pembayaran", "lainnya"],
  })
    .notNull()
    .default("lainnya"),
  subject: text("subject").notNull(),
  // The opening message. Follow-up replies live in ticket_messages so the
  // whole conversation (including tickets created before replies existed)
  // can be rendered in order.
  message: text("message").notNull(),
  status: text("status", { enum: ["open", "answered", "closed"] })
    .notNull()
    .default("open"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull().default(0),
});

// One follow-up message in a support ticket conversation, from either the
// ticket owner or an admin. sender_name is snapshotted for display.
export const ticketMessages = sqliteTable("ticket_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ticketId: integer("ticket_id").notNull(),
  senderUserId: integer("sender_user_id"),
  senderRole: text("sender_role", { enum: ["user", "admin"] })
    .notNull()
    .default("user"),
  senderName: text("sender_name").notNull().default(""),
  body: text("body").notNull(),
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
  // Official SocialBoost Telegram support link (canonical https://t.me/…
  // URL normalized server-side from the admin's link/username). Defaults
  // to the owner's official link https://t.me/socialboostind (provided by
  // the owner), so the "Chat Telegram" button shows out of the box; admin
  // can change or clear it in Panel Admin at any time.
  supportTelegramUrl: text("support_telegram_url")
    .notNull()
    .default("https://t.me/socialboostind"),
  // Set once the default Telegram link above has been applied to an
  // existing settings row (migration / standalone startup), so an admin
  // who later clears the link does not get it refilled on restart.
  supportTelegramSeeded: integer("support_telegram_seeded").notNull().default(0),
  // Manual payment/top-up instructions (transfer destination) written by
  // admin; empty = admin has not published a destination yet.
  topupInstructions: text("topup_instructions").notNull().default(""),
  // Set once the default manual-order services have been seeded, so an admin
  // who deletes every service does not get them resurrected on next load.
  servicesSeeded: integer("services_seeded").notNull().default(0),
  // Set once pre-existing accounts have been grandfathered as
  // email-verified (standalone startup), so new unverified accounts are
  // never auto-verified by a later restart.
  emailVerificationSeeded: integer("email_verification_seeded").notNull().default(0),
});

// Advertiser services with admin-set price per 1,000 units. Rows only exist
// once admin overrides a price; defaults live in actions.ts.
export const campaignServices = sqliteTable("campaign_services", {
  serviceKey: text("service_key").primaryKey(),
  pricePer1000: integer("price_per_1000").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const campaigns = sqliteTable("campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  serviceKey: text("service_key").notNull(),
  platform: text("platform").notNull(),
  targetUrl: text("target_url").notNull(),
  quantity: integer("quantity").notNull(),
  fulfilled: integer("fulfilled").notNull().default(0),
  pricePer1000: integer("price_per_1000").notNull(),
  unitPrice: integer("unit_price").notNull(),
  rewardPerUnit: integer("reward_per_unit").notNull(),
  totalCost: integer("total_cost").notNull(),
  refundedAmount: integer("refunded_amount").notNull().default(0),
  status: text("status", { enum: ["active", "completed", "cancelled"] })
    .notNull()
    .default("active"),
  createdAt: integer("created_at").notNull(),
  finishedAt: integer("finished_at"),
});

export const advertiserTopups = sqliteTable("advertiser_topups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  amount: integer("amount").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank", "qris"] }).notNull(),
  // Snapshot of the admin payment account shown to the buyer at request
  // time, so later admin edits never rewrite where this top-up was sent.
  accountName: text("account_name").notNull().default(""),
  accountNumber: text("account_number").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  // QRIS image snapshot: "default" = bundled QRIS image, data URL = admin's
  // replacement image, "" = not a QRIS top-up.
  qrImage: text("qr_image").notNull().default(""),
  proof: text("proof").notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] })
    .notNull()
    .default("pending"),
  createdAt: integer("created_at").notNull(),
  reviewedAt: integer("reviewed_at"),
});

export const advertiserTransactions = sqliteTable("advertiser_transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  type: text("type", {
    enum: ["top_up", "campaign_charge", "campaign_refund", "order_charge", "order_refund"],
  }).notNull(),
  amount: integer("amount").notNull(),
  description: text("description").notNull(),
  campaignId: integer("campaign_id"),
  orderId: integer("order_id"),
  createdAt: integer("created_at").notNull(),
});

// ------------------------------------------------------ manual orders
// Buyer-facing services for the manual ordering system. Admin can add,
// edit (including price per 1,000), deactivate, and delete services.
// The provider_* columns are reserved for a future Provider API
// integration: they stay null while fulfillment is manual, so connecting
// a provider later only fills these in instead of rebuilding the schema.
export const services = sqliteTable("services", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  platform: text("platform", {
    enum: ["instagram", "tiktok", "youtube", "telegram"],
  }).notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  pricePer1000: integer("price_per_1000").notNull(),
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
  providerPricePer1000: integer("provider_price_per_1000"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

// One buyer order. Service name/platform/price are snapshotted at checkout
// so later admin price changes or service deletion never rewrite history.
// provider_* fields mirror what an SMM provider API returns (provider order
// id, status, charge, start count, remains) and stay null for manual orders.
export const orders = sqliteTable("orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderCode: text("order_code").notNull().unique(),
  userId: integer("user_id").notNull(),
  serviceId: integer("service_id"),
  serviceSlug: text("service_slug").notNull(),
  serviceName: text("service_name").notNull(),
  platform: text("platform").notNull(),
  targetUrl: text("target_url").notNull(),
  quantity: integer("quantity").notNull(),
  pricePer1000: integer("price_per_1000").notNull(),
  totalPrice: integer("total_price").notNull(),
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
  // Snapshot of the admin payment account displayed for this order's
  // chosen method at checkout, so admin verifies the proof against the
  // exact destination the buyer was shown even if settings change later.
  paymentAccountName: text("payment_account_name").notNull().default(""),
  paymentAccountNumber: text("payment_account_number").notNull().default(""),
  paymentBankName: text("payment_bank_name").notNull().default(""),
  // QRIS image snapshot shown at checkout: "default" = bundled QRIS image,
  // data URL = admin's replacement image, "" = not a QRIS order.
  paymentQrImage: text("payment_qr_image").notNull().default(""),
  paymentProof: text("payment_proof").notNull().default(""),
  paymentSubmittedAt: integer("payment_submitted_at"),
  paymentVerifiedAt: integer("payment_verified_at"),
  paymentVerifiedBy: integer("payment_verified_by"),
  adminNote: text("admin_note").notNull().default(""),
  refundAmount: integer("refund_amount").notNull().default(0),
  refundMethod: text("refund_method", { enum: ["balance", "manual_transfer"] }),
  refundNote: text("refund_note").notNull().default(""),
  refundedAt: integer("refunded_at"),
  fulfillmentType: text("fulfillment_type", { enum: ["manual", "provider"] })
    .notNull()
    .default("manual"),
  providerId: text("provider_id"),
  providerOrderId: text("provider_order_id"),
  providerStatus: text("provider_status"),
  providerCharge: integer("provider_charge"),
  startCount: integer("start_count"),
  remains: integer("remains"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  completedAt: integer("completed_at"),
});

// Every payment attempt for an order (manual transfer proof today; the
// gateway_* columns leave room for a payment gateway later). An order only
// reaches payment_success through a verified row here.
export const orderPayments = sqliteTable("order_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull(),
  userId: integer("user_id").notNull(),
  method: text("method", { enum: ["dana", "ovo", "gopay", "bank", "qris", "balance"] }).notNull(),
  amount: integer("amount").notNull(),
  proof: text("proof").notNull().default(""),
  status: text("status", { enum: ["pending", "verified", "rejected"] })
    .notNull()
    .default("pending"),
  gateway: text("gateway"),
  gatewayReference: text("gateway_reference"),
  verifiedBy: integer("verified_by"),
  verifiedAt: integer("verified_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

// Audit trail of every order status change (buyer, admin, or system).
export const orderStatusHistory = sqliteTable("order_status_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  actorUserId: integer("actor_user_id"),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

// Admin payment accounts buyers transfer to (manual payment, no gateway).
// One row per method, created only when admin saves it; a method is shown
// at checkout only when active with a complete name/number (plus bank
// name for bank). No account numbers are seeded or invented. QRIS is the
// exception: with no row it defaults to the owner's bundled QRIS image
// (ULTRAMANSHOP, client/src/assets/qris-ultramanshop.png) and active;
// saving a row lets admin deactivate it, rename the owner, or replace the
// image (qr_image holds the replacement as a data URL; "" = bundled image).
export const paymentMethods = sqliteTable("payment_methods", {
  method: text("method", { enum: ["dana", "gopay", "ovo", "bank", "qris"] }).primaryKey(),
  accountName: text("account_name").notNull().default(""),
  accountNumber: text("account_number").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  qrImage: text("qr_image").notNull().default(""),
  active: integer("active").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});
