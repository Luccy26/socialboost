import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
ArrowDownToLine,
ArrowLeft,
ArrowRight,
BadgeCheck,
BookOpen,
Bell,
Check,
ChevronDown,
CircleCheck,
CircleQuestionMark,
CircleX,
ClipboardCheck,
Clock,
Coins,
Copy,
ExternalLink,
Eye,
EyeOff,
Flame,
Gift,
Landmark,
LayoutDashboard,
LifeBuoy,
Link2,
ListTodo,
Lock,
LogOut,
Mail,
Megaphone,
MessageCircle,
Moon,
Plus,
QrCode,
ReceiptText,
Search,
Send,
ShieldCheck,
Smartphone,
Sparkles,
Sun,
Target,
TrendingUp,
Trophy,
Upload,
User,
Users,
Wallet,
X,
Zap,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
// The owner's own QRIS (ULTRAMANSHOP) bundled as the default QRIS image;
// admin can replace it in Panel Admin → Metode Pembayaran.
import qrisDefaultImage from "./assets/qris-ultramanshop.png";
import { DEFAULT_QRIS_PAYLOAD, dynamicQrisQr, isValidQrisPayload } from "./qris";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Task = State["tasks"][number];
type Completion = State["completions"][number];
type Tx = State["transactions"][number];
type AppUser = NonNullable<State["user"]>;
type SupportTicket = State["tickets"][number];
type LinkedAccount = State["linkedAccounts"][number];

type Page =
  | "landing"
  | "login"
  | "register"
  | "dashboard"
  | "tasks"
  | "my-tasks"
  | "linked-accounts"
  | "wallet"
  | "withdraw"
  | "referral"
  | "profile"
  | "transactions"
  | "campaigns"
  | "guide"
  | "faq"
  | "support"
  | "terms"
  | "privacy"
  | "admin";

const PLATFORMS = [
  { id: "instagram", label: "Instagram", color: "#E1306C", soft: "rgba(225,48,108,0.12)" },
  { id: "tiktok", label: "TikTok", color: "#25F4EE", soft: "rgba(37,244,238,0.14)" },
  { id: "youtube", label: "YouTube", color: "#FF0033", soft: "rgba(255,0,51,0.10)" },
  { id: "telegram", label: "Telegram", color: "#229ED9", soft: "rgba(34,158,217,0.12)" },
] as const;

// SocialBoost is exactly four platforms (Instagram, TikTok, YouTube,
// Telegram). "website" only survives as a label for legacy campaign tasks
// created before that was settled; it is never offered as a platform.
function platformMeta(id: string) {
  if (id === "website") {
    return { id: "website", label: "Situs Web", color: "#8b5cf6", soft: "rgba(139,92,246,0.12)" };
  }
  return PLATFORMS.find((p) => p.id === id) ?? PLATFORMS[0];
}

function fmtRp(n: number): string {
  return `Rp${Math.abs(n).toLocaleString("id-ID")}`;
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function fmtDateTime(ts: number): string {
  return new Date(ts).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Referral links are built only from the admin-configured public base URL
// (Panel Admin → Pengaturan platform). Until the site is deployed publicly
// and that URL is filled in, there is no link to share — only the code.
function referralLink(publicBaseUrl: string, code: string): string {
  if (!publicBaseUrl) return "";
  return `${publicBaseUrl}/?ref=${encodeURIComponent(code)}`;
}

// Reads an incoming referral code from the address the visitor arrived with:
// ?ref=KODE, #ref=KODE, or #/register?ref=KODE. The code is remembered so it
// still prefills registration if the visitor browses first.
function incomingReferralCode(): string {
  try {
    const fromSearch = new URLSearchParams(window.location.search).get("ref");
    const hash = window.location.hash.replace(/^#\/?/, "");
    const fromHash = new URLSearchParams(hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash).get("ref");
    const code = (fromSearch ?? fromHash ?? "").trim().toUpperCase().slice(0, 30);
    if (code) {
      try {
        localStorage.setItem("socialboost-ref", code);
      } catch {
        /* ignore */
      }
      return code;
    }
    return localStorage.getItem("socialboost-ref") ?? "";
  } catch {
    return "";
  }
}

// Reads an email-verification token from ?verify=TOKEN (the link Brevo
// emails on registration). The App verifies it once on load, then strips
// it from the address bar so it is not reused or shared by accident.
function incomingVerifyToken(): string {
  try {
    const fromSearch = new URLSearchParams(window.location.search).get("verify");
    const hash = window.location.hash.replace(/^#\/?/, "");
    const fromHash = new URLSearchParams(
      hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash,
    ).get("verify");
    return (fromSearch ?? fromHash ?? "").trim().slice(0, 200);
  } catch {
    return "";
  }
}

function levelOf(xp: number): { level: number; into: number; span: number; pct: number } {
  const level = Math.floor(Math.sqrt(xp / 100)) + 1;
  const floorXp = (level - 1) * (level - 1) * 100;
  const nextXp = level * level * 100;
  const into = xp - floorXp;
  const span = nextXp - floorXp;
  return { level, into, span, pct: Math.min(100, Math.round((into / span) * 100)) };
}

function PlatformIcon({ platform, size = 22 }: { platform: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (platform === "instagram") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.2" cy="6.8" r="0.6" fill="currentColor" />
      </svg>
    );
  }
  if (platform === "youtube") {
    return (
      <svg {...common}>
        <rect x="2.5" y="5" width="19" height="14" rx="4" />
        <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (platform === "telegram") {
    return (
      <svg {...common}>
        <path d="M21 3L10.5 13.5" />
        <path d="M21 3l-6.8 18-3.7-7.5L3 9.8z" />
      </svg>
    );
  }
  if (platform === "website") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18" />
        <path d="M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" />
      </svg>
    );
  }
  // TikTok: stylised musical note
  return (
    <svg {...common}>
      <path d="M9 18.5a3.5 3.5 0 1 1-3.5-3.5" />
      <path d="M9 18.5V5c.6 2.8 2.6 4.8 5.5 5.2" />
      <path d="M14.5 5c.3 1.9 1.7 3.4 3.5 3.8" />
    </svg>
  );
}

function Logo({ onClick }: { onClick?: () => void }) {
  const inner = (
    <>
      <span className="grad flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-lg sm:h-9 sm:w-9">
        <Zap size={19} fill="currentColor" />
      </span>
      <span className="truncate font-display text-sm font-extrabold tracking-tight sm:text-lg">
        Social<span className="grad-text">Boost</span>
      </span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label="SocialBoost — ke beranda" className="flex min-w-0 items-center gap-2.5">
        {inner}
      </button>
    );
  }
  return <span className="flex min-w-0 items-center gap-2.5">{inner}</span>;
}

function ThemeToggle({ theme, onToggle }: { theme: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={theme === "dark" ? "Aktifkan mode terang" : "Aktifkan mode gelap"}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
    >
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

function ProgressBar({ pct, light = false }: { pct: number; light?: boolean }) {
  return (
    <div
      className={`h-2.5 w-full overflow-hidden rounded-full ${light ? "bg-white/25" : "bg-[var(--soft)]"}`}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`h-full rounded-full transition-all duration-500 ${light ? "bg-white" : "grad"}`}
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    in_progress: { label: "Sedang dikerjakan", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
    submitted: { label: "Pending", cls: "bg-violet-500/15 text-violet-600 dark:text-violet-400" },
    approved: { label: "Approved", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    completed: { label: "Completed", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    rejected: { label: "Rejected", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
    pending: { label: "Pending", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
    processing: { label: "Processing", cls: "bg-violet-500/15 text-violet-600 dark:text-violet-400" },
    active: { label: "Aktif", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    suspended: { label: "Dinonaktifkan", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
    open: { label: "Terbuka", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
    answered: { label: "Dijawab", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    closed: { label: "Ditutup", cls: "bg-zinc-500/15 text-zinc-500" },
    cancelled: { label: "Dibatalkan", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
  };
  const item = map[status] ?? { label: status, cls: "bg-zinc-500/15 text-zinc-500" };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${item.cls}`}>
      {item.label}
    </span>
  );
}

interface Toast {
  id: number;
  message: string;
  kind: "success" | "error";
}

interface Ctx {
  state: State;
  user: AppUser | null;
  token: string;
  go: (page: Page) => void;
  toast: (message: string, kind?: "success" | "error") => void;
  run: (
    fn: () => Promise<{ success: boolean; message: string }>,
  ) => Promise<{ success: boolean; message: string }>;
  openTask: (task: Task) => void;
  search: string;
  setSearch: (value: string) => void;
}

function completionFor(state: State, taskId: number): Completion | undefined {
  const rows = state.completions.filter((c) => c.taskId === taskId);
  return rows.find((c) => c.status !== "rejected") ?? rows[0];
}

// Linked accounts: a worker must have an approved linked account for a
// platform before starting tasks there. Rows arrive newest first; the
// active account is the newest approved one (a pending replacement does
// not deactivate it until admin approves the replacement).
function activeLinkedAccount(state: State, platform: string): LinkedAccount | undefined {
  return state.linkedAccounts.find(
    (a) => a.platform === platform && a.status === "approved",
  );
}

function latestLinkedAccount(state: State, platform: string): LinkedAccount | undefined {
  return state.linkedAccounts.find((a) => a.platform === platform);
}

function LinkedStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    pending: {
      label: "Menunggu Verifikasi",
      cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    },
    approved: {
      label: "Disetujui",
      cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    },
    rejected: {
      label: "Ditolak",
      cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
    },
    none: { label: "Belum ditautkan", cls: "bg-zinc-500/15 text-zinc-500" },
  };
  const item = map[status] ?? map.none;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${item?.cls ?? ""}`}>
      {item?.label ?? status}
    </span>
  );
}

// Reads an uploaded profile screenshot and shrinks it (max 1600px, then
// smaller/lossier only if still too big) so it fits the server size cap
// while the username on the profile stays readable for admin.
async function proofImageFileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas tidak tersedia");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      const jpeg = canvas.toDataURL("image/jpeg", 0.85);
      if (jpeg.length <= 1_200_000) return jpeg;
      scale *= 0.75;
    }
    throw new Error("gambar terlalu besar");
  } finally {
    bitmap.close();
  }
}

// Profile screenshot thumbnail that expands to a full-screen view on tap,
// so admin can read the username/photo on the proof before deciding.
function ProofScreenshot({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Perbesar ${alt}`}
        className="block overflow-hidden rounded-2xl border border-[var(--border)]"
      >
        <img src={src} alt={alt} className="max-h-56 w-full object-cover object-top" />
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          onClick={() => setOpen(false)}
        >
          <img
            src={src}
            alt={alt}
            className="max-h-[90vh] max-w-full rounded-2xl object-contain"
          />
          <button
            type="button"
            aria-label="Tutup screenshot"
            onClick={() => setOpen(false)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white"
          >
            <X size={19} />
          </button>
        </div>
      )}
    </>
  );
}

// Buyer payment proof is a required photo/screenshot upload. The file is
// downscaled to a JPEG data URL (proofImageFileToDataUrl) before it is
// sent, exactly like linked-account profile screenshots.
function PaymentProofUpload({
  id,
  label,
  ariaLabel,
  value,
  disabled,
  onChange,
  onError,
}: {
  id: string;
  label: string;
  ariaLabel: string;
  value: string;
  disabled?: boolean;
  onChange: (dataUrl: string) => void;
  onError: (message: string) => void;
}) {
  const [reading, setReading] = useState(false);
  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onError(
        "Bukti pembayaran harus berupa foto/screenshot. Unggah screenshot bukti pembayaran (JPG atau PNG).",
      );
      return;
    }
    setReading(true);
    try {
      onChange(await proofImageFileToDataUrl(file));
    } catch {
      onError(
        "Foto itu tidak bisa dibaca (formatnya mungkin HEIC). Unggah screenshot bukti pembayaran dalam format JPG atau PNG.",
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-bold">
        {label}
      </label>
      <p className="mb-2 text-sm text-[var(--dim)]">
        Unggah screenshot/foto bukti pembayaran yang jelas — nominal, tujuan
        pembayaran, dan waktu transaksi harus terlihat.
      </p>
      <input
        id={id}
        type="file"
        accept="image/*"
        className="input"
        aria-label={ariaLabel}
        disabled={disabled || reading}
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {reading && (
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          Membaca foto…
        </p>
      )}
      {value && (
        <div className="mt-3">
          <ProofScreenshot src={value} alt="Foto bukti pembayaran yang akan dikirim" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold text-[var(--dim)]">
              Ketuk gambar untuk memperbesar. Pastikan nominal dan tujuan
              terlihat jelas.
            </p>
            <button
              type="button"
              className="btn-ghost !px-3 !py-1.5 text-xs"
              disabled={disabled}
              onClick={() => onChange("")}
            >
              <X size={13} /> Hapus foto
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Renders a stored payment proof: photo thumbnail (tap to enlarge) for new
// uploads; legacy text/link proofs from before photo upload still render
// as text so old orders never break.
function PaymentProofView({ proof, alt }: { proof: string; alt: string }) {
  if (!proof) return null;
  if (proof.startsWith("data:image/")) {
    return (
      <div className="mt-2 max-w-sm">
        <ProofScreenshot src={proof} alt={alt} />
        <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
          Foto bukti pembayaran — ketuk untuk memperbesar.
        </p>
      </div>
    );
  }
  return (
    <p className="mt-1 break-all text-sm text-[var(--dim)]">
      Bukti:{" "}
      {/^https?:\/\//i.test(proof) ? (
        <a
          href={proof}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          {proof}
        </a>
      ) : (
        <strong className="text-[var(--text)]">{proof}</strong>
      )}
    </p>
  );
}

function CountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="grad ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-extrabold text-white">
      {count}
    </span>
  );
}

// Everything waiting for admin review, as labelled counts for badges.
function adminAlertItems(state: State): Array<{ label: string; count: number }> {
  const alerts = state.admin?.alerts;
  if (!alerts) return [];
  return [
    { label: "Bukti tugas baru", count: alerts.taskProofs },
    { label: "Penarikan baru", count: alerts.withdrawals },
    { label: "Top-up pengiklan baru", count: alerts.topups },
    { label: "Pembayaran pesanan menunggu verifikasi", count: alerts.orderPayments },
    { label: "Pesanan siap ditugaskan ke pekerja", count: alerts.ordersReadyToAssign },
    { label: "Tiket Dukungan baru/menunggu balasan", count: alerts.tickets },
    { label: "Penautan akun menunggu verifikasi", count: alerts.linkedAccounts },
    { label: "Pengguna menunggu verifikasi email", count: alerts.unverifiedUsers },
  ].filter((item) => item.count > 0);
}

function AdminAlertsCard({ ctx, showButton = true }: { ctx: Ctx; showButton?: boolean }) {
  const items = adminAlertItems(ctx.state);
  const total = ctx.state.admin?.alerts.total ?? 0;
  if (!ctx.state.admin || total === 0) return null;
  return (
    <section className="card mt-5 p-5" aria-label="Pemberitahuan admin">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grad relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
          <Bell size={20} />
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-extrabold text-white">
            {total}
          </span>
        </span>
        <div className="min-w-[200px] flex-1">
          <h2 className="font-display text-lg font-extrabold">
            Pemberitahuan admin — {total} belum ditinjau
          </h2>
          <p className="text-sm text-[var(--dim)]">
            Ada aktivitas baru yang menunggu kamu di Panel Admin.
          </p>
        </div>
        {showButton && (
          <button type="button" onClick={() => ctx.go("admin")} className="btn-primary !py-2">
            Buka Panel Admin
          </button>
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-2">
        {items.map((item) => (
          <li
            key={item.label}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--soft)] px-3 py-1.5 text-sm font-bold"
          >
            {item.label}
            <span className="grad flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-extrabold text-white">
              {item.count}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmailUnverifiedBanner({ ctx }: { ctx: Ctx }) {
  if (!ctx.user || ctx.user.emailVerified) return null;
  return (
    <section
      className="mt-5 rounded-[var(--radius)] border border-amber-500/40 bg-amber-500/10 p-5"
      aria-label="Email belum terverifikasi"
    >
      <p className="flex flex-wrap items-center gap-2 font-display font-extrabold text-amber-700 dark:text-amber-400">
        <Mail size={18} /> Email belum terverifikasi
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
        Email <strong className="text-[var(--text)]">{ctx.user.email}</strong> belum
        terverifikasi. Akun yang belum terverifikasi tidak bisa mengerjakan
        tugas dan tidak bisa menarik saldo. Klik tautan verifikasi yang kami
        kirim ke email kamu (cek juga folder spam/promosi), atau kirim ulang
        emailnya. Jika tetap gagal, minta admin memverifikasi lewat halaman
        Dukungan atau Telegram resmi SocialBoost.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() =>
            ctx.run(() => api.resendVerificationEmail({ token: ctx.token }))
          }
          className="btn-primary !px-4 !py-2 text-sm"
        >
          Kirim Ulang Email Verifikasi
        </button>
        <button type="button" onClick={() => ctx.go("support")} className="btn-ghost !px-4 !py-2 text-sm">
          Minta Verifikasi di Dukungan
        </button>
        <TelegramSupportButton url={ctx.state.settings.supportTelegramUrl} />
      </div>
    </section>
  );
}

// Admin transfer proof on a completed withdrawal: screenshot, link, or
// transfer reference number.
function TransferProofView({ proof }: { proof: string }) {
  if (!proof) return null;
  if (proof.startsWith("data:image/")) {
    return (
      <div className="mt-2">
        <p className="mb-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
          Bukti transfer dari admin:
        </p>
        <ProofScreenshot src={proof} alt="Bukti transfer penarikan dari admin" />
      </div>
    );
  }
  return (
    <p className="mt-2 break-all text-sm">
      <span className="font-bold text-emerald-600 dark:text-emerald-400">
        Bukti transfer dari admin:{" "}
      </span>
      {/^https?:\/\//i.test(proof) ? (
        <a
          href={proof}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          {proof}
        </a>
      ) : (
        <strong>{proof}</strong>
      )}
    </p>
  );
}

function TaskCard({ ctx, task }: { ctx: Ctx; task: Task }) {
  const meta = platformMeta(task.platform);
  const completion = ctx.user ? completionFor(ctx.state, task.id) : undefined;
  const status = completion?.status;
  // Starting a task requires an approved linked account for its platform.
  const needsLink =
    Boolean(ctx.user) &&
    task.platform !== "website" &&
    !activeLinkedAccount(ctx.state, task.platform);
  const linkPending =
    needsLink && latestLinkedAccount(ctx.state, task.platform)?.status === "pending";
  // Quota full (admin-set quota, or campaign/order quantity): workers who
  // have not started yet cannot start; own in-progress/submitted work
  // stays reachable through the status buttons below.
  const quotaFull = task.quotaLeft !== null && task.quotaLeft <= 0;
  return (
    <article className="card fade-up flex flex-col gap-3 p-5 transition hover:-translate-y-0.5 hover:shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{ background: meta.soft, color: meta.color }}
        >
          <PlatformIcon platform={task.platform} size={24} />
        </span>
        <div className="flex flex-col items-end gap-1">
          <span className="font-display text-lg font-extrabold text-[var(--accent)]">{fmtRp(task.reward)}</span>
          {task.popular === 1 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
              <Flame size={11} /> Populer
            </span>
          )}
          {task.campaignId !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
              <Megaphone size={11} /> Kampanye
              {task.quotaLeft !== null ? ` · sisa ${task.quotaLeft}` : ""}
            </span>
          )}
          {task.orderId !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
              <Megaphone size={11} /> Pesanan pengiklan
              {task.quotaLeft !== null ? ` · sisa ${task.quotaLeft}` : ""}
            </span>
          )}
          {task.campaignId === null && task.orderId === null && task.quota > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                quotaFull
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  : "bg-[var(--soft)] text-[var(--accent)]"
              }`}
            >
              <Users size={11} />{" "}
              {quotaFull ? "Kuota penuh" : `Sisa kuota: ${task.quotaLeft ?? task.quota}`}
            </span>
          )}
        </div>
      </div>
      <div className="flex-1">
        <p className="text-xs font-bold uppercase tracking-wide" style={{ color: meta.color }}>
          {meta.label}
        </p>
        <h3 className="mt-1 font-display text-base font-bold leading-snug">{task.title}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-[var(--dim)]">{task.description}</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--dim)]">
          <Clock size={15} /> ±{task.estMinutes} menit
        </span>
        {status === "approved" ? (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3.5 py-2 text-sm font-bold text-emerald-600">
            <CircleCheck size={16} /> Approved
          </span>
        ) : status === "submitted" ? (
          <button type="button" onClick={() => ctx.openTask(task)} className="btn-ghost !px-3.5 !py-2 text-sm">
            Pending
          </button>
        ) : status === "in_progress" ? (
          <button type="button" onClick={() => ctx.openTask(task)} className="btn-primary !px-3.5 !py-2 text-sm">
            Lanjutkan
          </button>
        ) : quotaFull ? (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/15 px-3.5 py-2 text-sm font-bold text-rose-600 dark:text-rose-400">
            <Users size={15} /> Kuota Penuh
          </span>
        ) : ctx.user && !ctx.user.emailVerified ? (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 px-3.5 py-2 text-sm font-bold text-amber-600 dark:text-amber-400">
            <Mail size={15} /> Email belum terverifikasi
          </span>
        ) : needsLink ? (
          <button
            type="button"
            onClick={() => ctx.go("linked-accounts")}
            className="btn-ghost !px-3.5 !py-2 text-sm"
          >
            <Link2 size={15} /> {linkPending ? "Menunggu Verifikasi" : "Tautkan Akun Dulu"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => (ctx.user ? ctx.openTask(task) : ctx.go("register"))}
            className="btn-primary !px-3.5 !py-2 text-sm"
          >
            Mulai Tugas
          </button>
        )}
      </div>
    </article>
  );
}

function SectionTitle({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="font-display text-xl font-extrabold">{title}</h2>
      {action}
    </div>
  );
}

function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--soft)] text-[var(--accent)]">
        {icon}
      </span>
      <h3 className="font-display text-lg font-bold">{title}</h3>
      <p className="max-w-sm text-sm text-[var(--dim)]">{body}</p>
      {action}
    </div>
  );
}

function TxRow({ tx }: { tx: Tx }) {
  const positive = tx.amount >= 0;
  const icon =
    tx.type === "withdraw" ? (
      <ArrowDownToLine size={18} />
    ) : tx.type === "referral" ? (
      <Gift size={18} />
    ) : tx.type === "refund" ? (
      <Wallet size={18} />
    ) : (
      <Coins size={18} />
    );
  return (
    <div className="flex items-center gap-3 py-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{tx.description}</p>
        <p className="text-xs text-[var(--dim)]">{fmtDateTime(tx.createdAt)}</p>
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className={`font-display text-sm font-extrabold ${positive ? "text-emerald-500" : "text-rose-500"}`}>
          {positive ? "+" : "−"}
          {fmtRp(tx.amount)}
        </span>
        <StatusBadge status={tx.status} />
      </div>
    </div>
  );
}

function faqs(minWithdraw: number, referralBonus: number) {
  return [
  {
    q: "Bagaimana cara mendapatkan reward di SocialBoost?",
    a: "Daftar akun, tautkan akun media sosialmu di halaman Akun Tertaut, lalu pilih tugas dari Instagram, TikTok, YouTube, atau Telegram, kerjakan sesuai instruksi dengan akun tertaut itu, dan kirim bukti yang mencantumkan username akun tertautmu. Setelah admin menyetujui bukti, reward langsung masuk ke saldo dompet kamu.",
  },
  {
    q: "Kenapa saya harus menautkan akun dulu sebelum mengerjakan tugas?",
    a: "Setiap platform ditautkan terpisah: misalnya untuk tugas Instagram, kamu wajib menautkan akun Instagram kamu dulu di halaman Akun Tertaut dengan mengisi username dan mengunggah screenshot profil (menunjukkan username dan foto profil) sebagai bukti akun itu milikmu. Akun yang ditautkan WAJIB publik (tidak privat) — akun privat akan langsung ditolak; untuk Telegram, akun/kanal harus bisa dilihat publik. Statusnya Menunggu Verifikasi sampai admin menyetujui; setelah Disetujui kamu bisa memulai tugas platform itu dengan akun tersebut. Bila ditolak, tautkan ulang dengan bukti yang benar. Mengganti akun juga harus diverifikasi lagi.",
  },
  {
    q: "Kenapa email saya harus diverifikasi admin?",
    a: "SocialBoost belum memakai layanan email otomatis, jadi email pengguna baru diverifikasi manual oleh admin. Selama statusnya \u201cEmail belum terverifikasi\u201d, kamu belum bisa mengerjakan tugas dan belum bisa menarik saldo. Minta verifikasi lewat halaman Dukungan atau Telegram resmi SocialBoost; setelah admin memverifikasi, status berubah menjadi Email terverifikasi dan semua fitur pekerja terbuka.",
  },
  {
    q: "Berapa minimal penarikan saldo?",
    a: `Penarikan bisa diajukan mulai ${fmtRp(minWithdraw)} ke DANA, OVO, GoPay, atau transfer bank. Statusnya berjalan Pending → Processing → Completed, atau Rejected jika ditolak. Saldo ditahan saat pengajuan dan dikembalikan otomatis jika ditolak.`,
  },
  {
    q: "Berapa lama proses penarikan?",
    a: "Penarikan diproses manual oleh admin setelah pengajuan masuk. Kamu akan menerima notifikasi di aplikasi begitu penarikan berhasil atau ditolak.",
  },
  {
    q: "Kenapa bukti tugas saya ditolak?",
    a: "Biasanya karena username tidak ditemukan, tugas belum benar-benar dikerjakan, atau akun tujuan sudah di-unfollow/unsubscribe. Kamu bisa mengerjakan ulang tugas yang ditolak.",
  },
  {
    q: "Bagaimana bonus referral bekerja?",
    a: `Bagikan link atau kode referral kamu dari halaman Referral. Teman yang membuka link langsung masuk halaman registrasi dengan kode kamu terisi otomatis. Saat teman itu menyelesaikan tugas pertamanya yang disetujui admin (Approved), kamu menerima bonus ${fmtRp(referralBonus)} ke saldo. Bonus hanya cair sekali per teman agar tidak bisa disalahgunakan.`,
  },
  {
    q: "Saya lupa kata sandi, bagaimana cara reset?",
    a: "Belum ada reset kata sandi otomatis lewat email. Buka halaman Dukungan, buat tiket kategori Akun & kata sandi dengan judul \u201cPermintaan reset kata sandi\u201d, dan tulis email akunmu. Admin akan memverifikasi kepemilikan akun lalu membantu reset kata sandi secara manual.",
  },
  {
    q: "Bagaimana cara menjadi pengiklan dan memesan layanan?",
    a: "Masuk ke akunmu, beralih ke sisi Pengiklan, lalu tekan Pesan Layanan: pilih platform (Instagram, TikTok, YouTube, atau Telegram), pilih jenis layanan, masukkan link target, dan tentukan jumlahnya. Harga dihitung otomatis. Checkout bisa dibayar manual (DANA, GoPay, OVO, bank, atau QRIS) — nama pemilik, nomor tujuan atau kode QRIS, dan total harga tampil otomatis sesuai metode yang dipilih — khusus QRIS nominalnya sudah terisi otomatis saat di-scan, jadi tidak perlu mengetik jumlah — lalu unggah foto/screenshot bukti pembayaran yang jelas (nominal, tujuan, dan waktu terlihat) — atau dari saldo pengiklan yang sudah terverifikasi. Pesanan diproses admin setelah pembayaran terverifikasi.",
  },
  {
    q: "Apa saja status pesanan pengiklan?",
    a: "Menunggu Pembayaran (baru checkout, belum transfer), Menunggu Verifikasi (bukti pembayaran terkirim), Pembayaran Berhasil (terverifikasi admin), Sedang Diproses (admin menugaskan pesanan ke pekerja dan progresnya mengikuti pengerjaan pekerja), lalu Selesai, Gagal, atau Refund. Pemenuhan dilakukan manual oleh admin/pekerja, jadi jumlah pesanan dibatasi maksimal 10.000 per pesanan dan pesanan besar membutuhkan waktu lebih lama. Bila pesanan gagal setelah pembayaran terverifikasi, admin dapat melakukan refund manual ke saldo pengiklan atau transfer manual.",
  },
  {
    q: "Apa itu level dan XP?",
    a: "Setiap tugas yang disetujui memberi XP. Makin banyak XP, makin tinggi level kamu — level ditampilkan sebagai badge di dashboard dan profil.",
  },
  {
    q: "Apakah boleh unfollow setelah tugas selesai?",
    a: "Tidak. Akun yang sudah di-follow, di-subscribe, atau grup yang sudah di-join harus dipertahankan minimal 7 hari. Melanggar aturan ini bisa membuat reward dibatalkan.",
  },
  ];
}


function SiteFooter({ ctx }: { ctx: Ctx }) {
  const supportEmail = ctx.state.settings.supportEmail;
  const linkCls = "hover:text-[var(--accent)]";
  return (
    <footer className="border-t border-[var(--border)] pb-safe">
      <div className="mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 sm:px-6 lg:flex-row">
        <Logo onClick={() => ctx.go(ctx.user ? "dashboard" : "landing")} />
        <nav
          className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-semibold text-[var(--dim)]"
          aria-label="Navigasi footer"
        >
          <button type="button" onClick={() => ctx.go("tasks")} className={linkCls}>Tugas</button>
          <button type="button" onClick={() => ctx.go("support")} className={linkCls}>Dukungan</button>
          <button type="button" onClick={() => ctx.go("guide")} className={linkCls}>Panduan</button>
          <button type="button" onClick={() => ctx.go("faq")} className={linkCls}>Tanya Jawab (FAQ)</button>
          <button type="button" onClick={() => ctx.go("terms")} className={linkCls}>Syarat &amp; Ketentuan</button>
          <button type="button" onClick={() => ctx.go("privacy")} className={linkCls}>Kebijakan Privasi</button>
          {!ctx.user && (
            <button type="button" onClick={() => ctx.go("login")} className={linkCls}>Masuk</button>
          )}
        </nav>
        <div className="text-center text-sm text-[var(--dim)] lg:text-right">
          {supportEmail && (
            <p>
              Email support:{" "}
              <a href={`mailto:${supportEmail}`} className="font-bold text-[var(--accent)] hover:underline">
                {supportEmail}
              </a>
            </p>
          )}
          <p>© {new Date().getFullYear()} SocialBoost</p>
        </div>
      </div>
    </footer>
  );
}

function LegalPage({ ctx, kind }: { ctx: Ctx; kind: "terms" | "privacy" }) {
  const minWithdraw = fmtRp(ctx.state.settings.minWithdraw);
  const supportEmail = ctx.state.settings.supportEmail;
  const sections: Array<{ title: string; body: string[] }> =
    kind === "terms"
      ? [
          {
            title: "1. Layanan SocialBoost",
            body: [
              "SocialBoost adalah platform tugas media sosial. Pengguna dapat mengerjakan tugas Instagram, TikTok, YouTube, dan Telegram, mengirim bukti pengerjaan, dan menerima reward ke saldo setelah bukti disetujui admin.",
              "Dengan membuat akun, kamu menyetujui Syarat & Ketentuan ini dan Kebijakan Privasi SocialBoost.",
            ],
          },
          {
            title: "2. Akun pengguna",
            body: [
              "Satu orang hanya boleh memiliki satu akun. Gunakan nama dan email yang benar, jaga kerahasiaan kata sandi, dan segera hubungi Support bila akunmu dipakai orang lain.",
              "Admin dapat menonaktifkan akun yang melanggar aturan, termasuk akun ganda, bot, akun palsu, spam, atau manipulasi reward dan referral.",
            ],
          },
          {
            title: "3. Tugas dan bukti pengerjaan",
            body: [
              "Sebelum memulai tugas di sebuah platform (Instagram, TikTok, YouTube, Telegram), kamu wajib menautkan akun platform itu di halaman Akun Tertaut dengan username dan screenshot profil sebagai bukti kepemilikan, dan penautan itu harus disetujui admin. Akun yang ditautkan WAJIB publik (tidak privat); akun privat akan langsung ditolak, dan untuk Telegram akun/kanal harus bisa dilihat publik. Satu akun media sosial hanya boleh ditautkan oleh satu pengguna. Kerjakan tugas dengan akun tertaut yang disetujui dan kirim bukti yang mencantumkan username akun tertaut tersebut. Reward hanya masuk saldo setelah admin menyetujui bukti; bukti yang ditolak dapat dikerjakan ulang bila tugas masih tersedia.",
              "Akun yang sudah di-follow, di-subscribe, atau grup/channel yang sudah di-join harus dipertahankan minimal 7 hari. Membatalkan tindakan itu lebih awal dapat membuat reward dibatalkan.",
            ],
          },
          {
            title: "4. Saldo dan penarikan",
            body: [
              `Penarikan dapat diajukan mulai ${minWithdraw} ke DANA, OVO, GoPay, atau transfer bank. Saldo ditahan saat pengajuan dan dikembalikan otomatis bila penarikan ditolak.`,
              "Penarikan diproses manual oleh admin dengan status Pending, Processing, lalu Completed atau Rejected. Pastikan nama dan nomor tujuan benar; kesalahan data tujuan adalah tanggung jawab pengguna.",
            ],
          },
          {
            title: "5. Referral",
            body: [
              "Bonus referral diberikan satu kali per teman yang mendaftar dengan kode/link kamu dan menyelesaikan tugas pertamanya yang disetujui admin. Referral ke akun sendiri atau akun palsu tidak berhak atas bonus dan dapat menyebabkan akun dinonaktifkan.",
            ],
          },
          {
            title: "6. Pengiklan dan pesanan layanan",
            body: [
              "Pengguna dapat beralih ke sisi Pengiklan dan memesan layanan Instagram, TikTok, YouTube, dan Telegram dengan memasukkan link target dan jumlah pembelian. Total harga dihitung otomatis dari harga per 1.000 yang diatur admin. Pembayaran dilakukan manual lewat DANA, OVO, GoPay, transfer bank, atau QRIS, atau dari saldo pengiklan yang terpisah dari saldo pekerja. Belum ada pembayaran otomatis/payment gateway.",
              "Pesanan berstatus Menunggu Pembayaran, lalu Menunggu Verifikasi setelah bukti pembayaran dikirim. Pesanan baru diproses setelah admin memverifikasi pembayaran (Pembayaran Berhasil), kemudian Sedang Diproses, dan berakhir Selesai, Gagal, atau Refund. Saldo dan status pembayaran tidak berubah tanpa verifikasi yang valid. Isi saldo pengiklan juga manual dan bertambah hanya setelah admin menyetujui bukti transfer.",
              "Refund dilakukan manual oleh admin untuk pembayaran yang sudah terverifikasi, ke saldo pengiklan atau transfer manual. Link target harus milik/diizinkan oleh pengiklan serta tidak melanggar kebijakan platform tujuan.",
            ],
          },
          {
            title: "7. Perubahan layanan",
            body: [
              "Daftar tugas, reward, dan minimum penarikan dapat berubah mengikuti pengaturan admin. Perubahan penting akan ditampilkan di website. Melanjutkan penggunaan layanan setelah perubahan berarti kamu menyetujui ketentuan terbaru.",
            ],
          },
        ]
      : [
          {
            title: "1. Data yang kami kumpulkan",
            body: [
              "Data akun: nama, email, dan kata sandi yang disimpan dalam bentuk hash (bukan teks asli). Data aktivitas: tugas yang dikerjakan, bukti pengerjaan (misalnya username), saldo, transaksi, referral, dan notifikasi. Data akun tertaut: username Instagram/TikTok/YouTube/Telegram yang kamu tautkan dan screenshot profil yang kamu unggah sebagai bukti kepemilikan, yang hanya dilihat admin untuk verifikasi penautan akun.",
              "Data penarikan: metode, nama pemilik, dan nomor e-wallet/bank tujuan yang kamu isi saat mengajukan penarikan. Data pengiklan: pesanan layanan, link target, saldo pengiklan, dan bukti pembayaran/transfer yang kamu kirim. Data Dukungan: nama, email, kategori, judul tiket, dan isi percakapan tiket yang kamu kirim.",
            ],
          },
          {
            title: "2. Penggunaan data",
            body: [
              "Data digunakan untuk menjalankan akun, memverifikasi bukti tugas, mengkreditkan reward, memproses penarikan, membayar bonus referral, menjawab tiket Dukungan, dan mencegah penyalahgunaan.",
              "Kami tidak menjual data pribadi pengguna kepada pihak lain.",
            ],
          },
          {
            title: "3. Penyimpanan di perangkat",
            body: [
              "Website menyimpan token sesi dan pilihan mode gelap/terang di penyimpanan lokal browser agar kamu tetap masuk dan tema pilihanmu bertahan setelah halaman dimuat ulang. Menghapus data browser akan mengeluarkan kamu dari akun di perangkat itu.",
            ],
          },
          {
            title: "4. Keamanan",
            body: [
              "Kata sandi di-hash, akun terkunci sementara setelah beberapa kali gagal login, dan akun yang dinonaktifkan admin tidak dapat masuk. Meski begitu, tidak ada sistem yang sepenuhnya bebas risiko; gunakan kata sandi yang unik dan jangan bagikan ke siapa pun, termasuk yang mengaku admin.",
            ],
          },
          {
            title: "5. Hak pengguna",
            body: [
              "Kamu dapat meminta perbaikan data akun atau penghapusan akun melalui halaman Dukungan. Permintaan diproses manual oleh admin setelah verifikasi kepemilikan akun; riwayat transaksi yang diperlukan untuk catatan pembayaran dapat tetap disimpan seperlunya.",
            ],
          },
        ];
  return (
    <div className="fade-up mx-auto w-full max-w-3xl">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">
        {kind === "terms" ? "Syarat & Ketentuan" : "Kebijakan Privasi"}
      </h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {kind === "terms"
          ? "Aturan penggunaan SocialBoost, tugas, reward, dan penarikan."
          : "Data apa yang dikumpulkan SocialBoost dan bagaimana data itu digunakan."}
      </p>
      <div className="card mt-7 flex flex-col gap-7 p-6 sm:p-8">
        {sections.map((section) => (
          <section key={section.title}>
            <h2 className="font-display text-lg font-bold">{section.title}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph} className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <section>
          <h2 className="font-display text-lg font-bold">
            {kind === "terms" ? "8. Kontak" : "6. Kontak"}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Pertanyaan tentang {kind === "terms" ? "ketentuan ini" : "privasi"} dapat dikirim lewat{" "}
            <button type="button" onClick={() => ctx.go("support")} className="font-bold text-[var(--accent)] hover:underline">
              halaman Dukungan
            </button>
            {supportEmail ? (
              <>
                {" "}atau email{" "}
                <a href={`mailto:${supportEmail}`} className="font-bold text-[var(--accent)] hover:underline">
                  {supportEmail}
                </a>
              </>
            ) : null}
            .
          </p>
        </section>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => ctx.go(kind === "terms" ? "privacy" : "terms")}
          className="btn-ghost"
        >
          {kind === "terms" ? "Baca Kebijakan Privasi" : "Baca Syarat & Ketentuan"}
        </button>
        <button type="button" onClick={() => ctx.go("support")} className="btn-primary">
          <LifeBuoy size={17} /> Hubungi Dukungan
        </button>
      </div>
    </div>
  );
}

function LandingPage({ ctx, theme, onToggleTheme }: { ctx: Ctx; theme: string; onToggleTheme: () => void }) {
  // Only tasks with a filled target URL count as active on the landing
  // page; link-less tasks are not counted or shown as available.
  const tasks = ctx.state.tasks.filter((t) => t.targetUrl.trim() !== "");
  const popular = [...tasks].sort((a, b) => b.popular - a.popular || b.reward - a.reward).slice(0, 6);
  const minReward = tasks.length ? Math.min(...tasks.map((t) => t.reward)) : 0;
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/85 pt-safe backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6">
          <Logo />
          <nav className="hidden items-center gap-6 text-sm font-semibold text-[var(--dim)] md:flex" aria-label="Navigasi utama">
            <button type="button" onClick={() => ctx.go("tasks")} className="hover:text-[var(--accent)]">Tugas</button>
            <button type="button" onClick={() => ctx.go("faq")} className="hover:text-[var(--accent)]">FAQ</button>
            <button type="button" onClick={() => ctx.go("support")} className="hover:text-[var(--accent)]">Dukungan</button>
          </nav>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={() => ctx.go("login")}
              className="btn-ghost whitespace-nowrap !px-2.5 !py-2 text-sm sm:!px-5"
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={() => ctx.go("register")}
              className="btn-primary whitespace-nowrap !px-3 !py-2 text-sm sm:!px-5"
            >
              Daftar Gratis
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6">
        <section className="grid items-center gap-10 py-12 lg:grid-cols-2 lg:py-20">
          <div className="fade-up">
            <span className="inline-flex items-center gap-2 rounded-full bg-[var(--soft)] px-3.5 py-1.5 text-sm font-bold text-[var(--accent)]">
              <Sparkles size={15} /> Platform tugas media sosial
            </span>
            <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.12] sm:text-5xl">
              Kerjakan tugas sosial media, <span className="grad-text">kumpulkan reward-nya.</span>
            </h1>
            <p className="mt-4 max-w-lg text-base leading-relaxed text-[var(--dim)] sm:text-lg">
              Follow, like, subscribe, dan join grup dari platform favoritmu. Setiap tugas
              selesai yang terverifikasi menambah saldo yang bisa kamu tarik ke e-wallet atau bank.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <button type="button" onClick={() => ctx.go("register")} className="btn-primary !px-6 !py-3 text-base">
                Mulai Earning <ArrowRight size={18} />
              </button>
              <button type="button" onClick={() => ctx.go("tasks")} className="btn-ghost !px-6 !py-3 text-base">
                Lihat Daftar Tugas
              </button>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-2">
              {PLATFORMS.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold"
                >
                  <span style={{ color: p.color }}>
                    <PlatformIcon platform={p.id} size={17} />
                  </span>
                  {p.label}
                </span>
              ))}
            </div>
          </div>

          <div className="card fade-up overflow-hidden !rounded-[28px] p-0">
            <div className="grad p-6 text-white">
              <p className="text-sm font-semibold text-white/85">Tugas populer saat ini</p>
              <p className="mt-1 font-display text-2xl font-extrabold">
                {tasks.length} tugas aktif
                {minReward > 0 ? ` · mulai ${fmtRp(minReward)}` : ""}
              </p>
              <p className="mt-1 text-sm text-white/85">Reward masuk saldo setelah bukti disetujui admin.</p>
            </div>
            <div className="divide-y divide-[var(--border)] px-5">
              {popular.slice(0, 4).map((task) => {
                const meta = platformMeta(task.platform);
                return (
                  <div key={task.id} className="flex items-center gap-3 py-3.5">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={task.platform} size={20} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-bold leading-snug [overflow-wrap:anywhere]">{task.title}</p>
                      <p className="text-xs text-[var(--dim)]">
                        {meta.label} · ±{task.estMinutes} menit
                      </p>
                    </div>
                    <span className="shrink-0 font-display text-sm font-extrabold text-[var(--accent)]">{fmtRp(task.reward)}</span>
                  </div>
                );
              })}
              {tasks.length === 0 && (
                <p className="py-6 text-center text-sm text-[var(--dim)]">Tugas baru sedang disiapkan admin.</p>
              )}
            </div>
            <div className="px-5 pb-5">
              <button type="button" onClick={() => ctx.go("register")} className="btn-primary w-full">
                Daftar & Ambil Tugas
              </button>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3 pb-14 lg:grid-cols-4">
          {[
            { icon: <ListTodo size={20} />, value: `${tasks.length} tugas`, label: "Aktif saat ini" },
            { icon: <Sparkles size={20} />, value: "4 platform", label: "IG · TikTok · YT · Telegram" },
            { icon: <Coins size={20} />, value: minReward > 0 ? `Mulai ${fmtRp(minReward)}` : "Reward tunai", label: "Per tugas selesai" },
            { icon: <Wallet size={20} />, value: `Mulai ${fmtRp(ctx.state.settings.minWithdraw)}`, label: "Minimal penarikan" },
          ].map((s) => (
            <div key={s.label} className="card p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
                {s.icon}
              </span>
              <p className="mt-3 font-display text-lg font-extrabold">{s.value}</p>
              <p className="text-sm text-[var(--dim)]">{s.label}</p>
            </div>
          ))}
        </section>

        <section className="pb-14">
          <SectionTitle title="Cara kerjanya" />
          <div className="grid gap-4 md:grid-cols-3">
            {[
              {
                step: "1",
                icon: <User size={22} />,
                title: "Buat akun gratis",
                body: "Daftar dengan nama, email, dan kata sandi. Punya kode referral teman? Masukkan saat mendaftar.",
              },
              {
                step: "2",
                icon: <Target size={22} />,
                title: "Tautkan akun & kerjakan tugas",
                body: "Tautkan akun Instagram, TikTok, YouTube, atau Telegram kamu (username + screenshot profil) dan tunggu persetujuan admin, lalu kerjakan tugas dengan akun tertaut itu dan kirim bukti username-nya.",
              },
              {
                step: "3",
                icon: <Wallet size={22} />,
                title: "Tarik reward",
                body: `Setelah admin menyetujui, reward masuk saldo. Tarik mulai ${fmtRp(ctx.state.settings.minWithdraw)} ke DANA, OVO, GoPay, atau bank.`,
              },
            ].map((s) => (
              <div key={s.step} className="card relative overflow-hidden p-6">
                <span className="absolute -right-2 -top-4 font-display text-7xl font-extrabold text-[var(--soft)]">
                  {s.step}
                </span>
                <span className="grad relative flex h-12 w-12 items-center justify-center rounded-2xl text-white">
                  {s.icon}
                </span>
                <h3 className="relative mt-4 font-display text-lg font-bold">{s.title}</h3>
                <p className="relative mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{s.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="pb-14">
          <SectionTitle
            title="Platform tugas, satu dompet"
            action={
              <button type="button" onClick={() => ctx.go("tasks")} className="text-sm font-bold text-[var(--accent)]">
                Semua tugas →
              </button>
            }
          />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {PLATFORMS.map((p) => {
              const list = tasks.filter((t) => t.platform === p.id);
              const max = list.length ? Math.max(...list.map((t) => t.reward)) : 0;
              return (
                <div key={p.id} className="card p-5">
                  <span
                    className="flex h-12 w-12 items-center justify-center rounded-2xl"
                    style={{ background: p.soft, color: p.color }}
                  >
                    <PlatformIcon platform={p.id} size={24} />
                  </span>
                  <h3 className="mt-3 font-display text-base font-bold">{p.label}</h3>
                  <p className="text-sm text-[var(--dim)]">
                    {list.length} tugas{max > 0 ? ` · s.d. ${fmtRp(max)}` : ""}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {popular.length > 0 && (
          <section className="pb-14">
            <SectionTitle title="Tugas populer" />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {popular.map((task) => (
                <TaskCard key={task.id} ctx={ctx} task={task} />
              ))}
            </div>
          </section>
        )}

        <section className="pb-14">
          <SectionTitle
            title="Untuk pengiklan"
            action={
              <button type="button" onClick={() => ctx.go("register")} className="text-sm font-bold text-[var(--accent)]">
                Pesan layanan →
              </button>
            }
          />
          <div className="card p-6">
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
              Pesan layanan Instagram, TikTok, YouTube, dan Telegram: pilih layanan, masukkan link
              target, dan tentukan jumlahnya. Harga dihitung otomatis, pembayaran manual
              diverifikasi admin, lalu pesanan diproses.
            </p>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {ctx.state.services.map((service) => {
                const meta = platformMeta(service.platform);
                return (
                  <li key={service.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] p-4">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={service.platform} size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold">{service.name}</span>
                      <span className="block text-xs text-[var(--dim)]">per 1.000</span>
                    </span>
                    <span className="font-display text-sm font-extrabold text-[var(--accent)]">
                      {fmtRp(service.pricePer1000)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <button type="button" onClick={() => ctx.go("register")} className="btn-primary mt-5">
              <Megaphone size={17} /> Daftar & Pesan Layanan
            </button>
          </div>
        </section>

        <section className="grad mb-14 rounded-[28px] p-8 text-center text-white sm:p-12">
          <h2 className="font-display text-3xl font-extrabold">Siap mengubah scroll jadi saldo?</h2>
          <p className="mx-auto mt-2 max-w-md text-white/85">
            Buat akun gratis dan ambil tugas pertamamu hari ini.
          </p>
          <button
            type="button"
            onClick={() => ctx.go("register")}
            className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-white px-7 py-3.5 font-display text-base font-extrabold text-[#c2187a] shadow-xl transition hover:-translate-y-0.5"
          >
            Daftar Sekarang <ArrowRight size={18} />
          </button>
        </section>
      </main>

      <SiteFooter ctx={ctx} />
    </div>
  );
}

function AuthPage({
  ctx,
  mode,
  onAuthed,
  theme,
  onToggleTheme,
  initialReferral = "",
  onForgotPassword,
}: {
  ctx: Ctx;
  mode: "login" | "register";
  onAuthed: (token: string) => void;
  theme: string;
  onToggleTheme: () => void;
  initialReferral?: string;
  onForgotPassword: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [referralCode, setReferralCode] = useState(initialReferral);
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const telegramUrl =
    ctx.state.settings.supportTelegramUrl || "https://t.me/socialboostind";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (mode === "register" && name.trim().length < 2) return setError("Nama minimal 2 karakter.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Format email tidak valid.");
    if (password.length < 8) return setError("Kata sandi minimal 8 karakter.");
    if (mode === "register" && (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password))) {
      return setError("Kata sandi harus mengandung huruf dan angka.");
    }
    if (mode === "register" && !agreed) {
      return setError("Centang persetujuan Syarat & Ketentuan dan Kebijakan Privasi untuk melanjutkan.");
    }
    setBusy(true);
    try {
      const result =
        mode === "register"
          ? await api.register({ name: name.trim(), email: email.trim(), password, referralCode: referralCode.trim() })
          : await api.login({ email: email.trim(), password });
      if (!result.success) {
        setError(result.message);
        return;
      }
      ctx.toast(result.message);
      onAuthed(result.token);
    } catch {
      setError("Terjadi gangguan. Coba lagi sebentar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/85 pt-safe backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6">
          <Logo onClick={() => ctx.go("landing")} />
          <nav className="hidden items-center gap-6 text-sm font-semibold text-[var(--dim)] md:flex" aria-label="Navigasi utama">
            <button type="button" onClick={() => ctx.go("tasks")} className="hover:text-[var(--accent)]">Tugas</button>
            <button type="button" onClick={() => ctx.go("faq")} className="hover:text-[var(--accent)]">FAQ</button>
            <button type="button" onClick={() => ctx.go("support")} className="hover:text-[var(--accent)]">Dukungan</button>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            {mode === "register" ? (
              <button type="button" onClick={() => ctx.go("login")} className="btn-ghost whitespace-nowrap !px-3.5 !py-2 sm:!px-5">
                Masuk
              </button>
            ) : (
              <button type="button" onClick={() => ctx.go("register")} className="btn-primary whitespace-nowrap !px-3.5 !py-2 sm:!px-5">
                Daftar Gratis
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 items-start justify-center px-4 pb-16 pt-8 sm:px-6 lg:items-center">
        <div className="card fade-up w-full max-w-md p-7 sm:p-9">
          <span className="grad flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-lg">
            <Zap size={26} fill="currentColor" />
          </span>
          <h1 className="mt-5 font-display text-3xl font-extrabold">
            {mode === "register" ? "Buat akun SocialBoost" : "Selamat datang kembali"}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            {mode === "register"
              ? "Daftar gratis. Setelah daftar, email kamu diverifikasi admin dulu sebelum bisa mengerjakan tugas atau menarik saldo."
              : "Masuk untuk melanjutkan tugas dan mengecek saldo kamu."}
          </p>
          <form onSubmit={submit} className="mt-7 flex w-full flex-col gap-4">
            {mode === "register" && (
              <div>
                <label htmlFor="auth-name" className="mb-1.5 block text-sm font-bold">Nama lengkap</label>
                <div className="relative">
                  <User size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                  <input
                    id="auth-name"
                    className="input !pl-10"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Nama kamu"
                    {...FIELDS.register.name}
                    autoComplete="name"
                  />
                </div>
              </div>
            )}
            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-sm font-bold">Email</label>
              <div className="relative">
                <Mail size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                <input
                  id="auth-email"
                  type="email"
                  className="input !pl-10"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  {...FIELDS.register.email}
                  autoComplete="email"
                />
              </div>
            </div>
            <div>
              <label htmlFor="auth-password" className="mb-1.5 block text-sm font-bold">Kata sandi</label>
              <div className="relative">
                <Lock size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  className="input !pl-10 !pr-11"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "Min. 8 karakter, huruf + angka" : "Kata sandi kamu"}
                  {...FIELDS.register.password}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                  className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)] hover:text-[var(--accent)]"
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            {mode === "register" && (
              <div>
                <label htmlFor="auth-referral" className="mb-1.5 block text-sm font-bold">
                  Kode referral <span className="font-semibold text-[var(--dim)]">(opsional)</span>
                </label>
                <input
                  id="auth-referral"
                  className="input uppercase"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value)}
                  placeholder="Contoh: ADI1234"
                  {...FIELDS.register.referralCode}
                />
                {initialReferral && referralCode === initialReferral && (
                  <p className="mt-1.5 text-xs font-semibold text-[var(--accent)]">
                    Kode referral dari link undangan sudah terisi otomatis.
                  </p>
                )}
              </div>
            )}
            {mode === "login" && (
              <>
                <div className="-mt-1 text-right">
                  <button
                    type="button"
                    onClick={onForgotPassword}
                    className="text-sm font-bold text-[var(--accent)] hover:underline"
                  >
                    Lupa kata sandi?
                  </button>
                </div>
                <div className="rounded-xl bg-[var(--soft)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                  <p>
                    <span className="font-bold text-[var(--text)]">
                      Reset kata sandi dilakukan manual oleh admin
                    </span>{" "}
                    — tidak ada reset mandiri. Hubungi admin lewat{" "}
                    <button
                      type="button"
                      onClick={onForgotPassword}
                      className="font-bold text-[var(--accent)] hover:underline"
                    >
                      halaman Dukungan
                    </button>{" "}
                    atau Telegram resmi SocialBoost{" "}
                    <a
                      href={telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="break-all font-bold text-[var(--accent)] hover:underline"
                    >
                      {telegramUrl}
                    </a>
                    .
                  </p>
                </div>
              </>
            )}
            {mode === "register" && (
              <label htmlFor="auth-agree" className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--dim)]">
                <input
                  id="auth-agree"
                  type="checkbox"
                  aria-label="Saya menyetujui Syarat & Ketentuan dan Kebijakan Privasi SocialBoost"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#f72585]"
                />
                <span>
                  Saya menyetujui{" "}
                  <button type="button" onClick={() => ctx.go("terms")} className="font-bold text-[var(--accent)] hover:underline">
                    Syarat &amp; Ketentuan
                  </button>{" "}
                  dan{" "}
                  <button type="button" onClick={() => ctx.go("privacy")} className="font-bold text-[var(--accent)] hover:underline">
                    Kebijakan Privasi
                  </button>{" "}
                  SocialBoost.
                </span>
              </label>
            )}
            {error && (
              <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy} className="btn-primary w-full !py-3.5 text-base">
              {busy ? "Memproses…" : mode === "register" ? "Daftar Sekarang" : "Masuk"}
            </button>
          </form>
          <p className="mt-6 text-center text-sm text-[var(--dim)]">
            {mode === "register" ? "Sudah punya akun? " : "Belum punya akun? "}
            <button
              type="button"
              onClick={() => ctx.go(mode === "register" ? "login" : "register")}
              className="font-bold text-[var(--accent)] hover:underline"
            >
              {mode === "register" ? "Masuk di sini" : "Daftar gratis"}
            </button>
          </p>
          <p className="mt-3 text-center text-xs text-[var(--dim)]">
            <button type="button" onClick={() => ctx.go("terms")} className="font-semibold hover:text-[var(--accent)] hover:underline">
              Syarat &amp; Ketentuan
            </button>
            {" · "}
            <button type="button" onClick={() => ctx.go("privacy")} className="font-semibold hover:text-[var(--accent)] hover:underline">
              Kebijakan Privasi
            </button>
          </p>
        </div>
      </main>
      <SiteFooter ctx={ctx} />
    </div>
  );
}

function DashboardPage({ ctx }: { ctx: Ctx }) {
  const user = ctx.user as AppUser;
  const lvl = levelOf(user.xp);
  const approved = ctx.state.completions.filter((c) => c.status === "approved");
  const pending = ctx.state.completions.filter((c) => c.status === "submitted");
  const today = new Date();
  const approvedToday = approved.filter((c) => {
    if (!c.reviewedAt) return false;
    const d = new Date(c.reviewedAt);
    return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  }).length;
  const dailyTarget = 5;
  const popular = [...ctx.state.tasks]
    .sort((a, b) => b.popular - a.popular || b.reward - a.reward)
    .slice(0, 4);

  const link = referralLink(ctx.state.settings.publicBaseUrl, user.referralCode);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(link || user.referralCode);
      ctx.toast(link ? "Link referral disalin." : "Kode referral disalin.");
    } catch {
      ctx.toast(link ? `Link referral kamu: ${link}` : `Kode referral kamu: ${user.referralCode}`);
    }
  }

  return (
    <div className="fade-up">
      <div className="mb-6">
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Halo, {user.name.split(" ")[0]} 👋</h1>
        <p className="mt-1 text-sm text-[var(--dim)]">Ini ringkasan reward dan progres kamu hari ini.</p>
      </div>

      <section className="grad relative overflow-hidden rounded-[28px] p-6 text-white shadow-xl sm:p-8">
        <div className="absolute -right-10 -top-10 h-44 w-44 rounded-full bg-white/10" aria-hidden />
        <div className="absolute -bottom-16 right-24 h-36 w-36 rounded-full bg-white/10" aria-hidden />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="text-sm font-semibold text-white/85">Saldo kamu</p>
            <p className="mt-1 font-display text-4xl font-extrabold sm:text-5xl">{fmtRp(user.balance)}</p>
            <p className="mt-2 text-sm text-white/85">
              Total reward terkumpul <strong className="text-white">{fmtRp(user.totalEarned)}</strong>
            </p>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => ctx.go("withdraw")}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-extrabold text-[#c2187a] transition hover:-translate-y-0.5"
              >
                <ArrowDownToLine size={16} /> Tarik Saldo
              </button>
              <button
                type="button"
                onClick={() => ctx.go("tasks")}
                className="inline-flex items-center gap-2 rounded-xl border border-white/50 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
              >
                <ListTodo size={16} /> Ambil Tugas
              </button>
            </div>
          </div>
          <div className="min-w-[200px] flex-1 sm:max-w-[260px]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-sm font-extrabold">
                <Trophy size={15} /> Level {lvl.level}
              </span>
              <span className="text-xs font-semibold text-white/85">
                {lvl.into}/{lvl.span} XP
              </span>
            </div>
            <div className="mt-2.5">
              <ProgressBar pct={lvl.pct} light />
            </div>
            <p className="mt-4 text-sm font-semibold text-white/85">
              Progress harian: {Math.min(approvedToday, dailyTarget)}/{dailyTarget} tugas
            </p>
            <div className="mt-2">
              <ProgressBar pct={(Math.min(approvedToday, dailyTarget) / dailyTarget) * 100} light />
            </div>
          </div>
        </div>
      </section>

      <AdminAlertsCard ctx={ctx} />
      <EmailUnverifiedBanner ctx={ctx} />

      {PLATFORMS.some((p) => !activeLinkedAccount(ctx.state, p.id)) && (
        <section className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="max-w-2xl text-sm font-semibold">
            <Link2 size={16} className="mr-1.5 inline text-[var(--accent)]" />
            Tautkan akun media sosialmu dulu — tugas di sebuah platform hanya
            bisa dimulai setelah akun platform itu ditautkan dan Disetujui admin.
          </p>
          <button
            type="button"
            onClick={() => ctx.go("linked-accounts")}
            className="btn-primary !py-2"
          >
            Akun Tertaut
          </button>
        </section>
      )}

      <section className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { icon: <Coins size={19} />, value: fmtRp(user.totalEarned), label: "Total reward" },
          { icon: <ClipboardCheck size={19} />, value: `${approved.length} tugas`, label: "Tugas selesai" },
          { icon: <Clock size={19} />, value: `${pending.length} tugas`, label: "Menunggu tinjauan" },
          { icon: <Users size={19} />, value: `${ctx.state.referrals.length} teman`, label: "Referral bergabung" },
        ].map((s) => (
          <div key={s.label} className="card p-4 sm:p-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
              {s.icon}
            </span>
            <p className="mt-3 font-display text-lg font-extrabold">{s.value}</p>
            <p className="text-sm text-[var(--dim)]">{s.label}</p>
          </div>
        ))}
      </section>

      <section className="mt-9">
        <SectionTitle
          title="Tugas populer"
          action={
            <button type="button" onClick={() => ctx.go("tasks")} className="text-sm font-bold text-[var(--accent)]">
              Lihat semua →
            </button>
          }
        />
        {popular.length ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {popular.map((task) => (
              <TaskCard key={task.id} ctx={ctx} task={task} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<ListTodo size={24} />}
            title="Belum ada tugas aktif"
            body="Admin sedang menyiapkan tugas baru. Cek lagi nanti ya."
          />
        )}
      </section>

      <div className="mt-9 grid gap-4 lg:grid-cols-2">
        <section className="card p-6">
          <div className="flex items-center gap-3">
            <span className="grad flex h-11 w-11 items-center justify-center rounded-2xl text-white">
              <Gift size={20} />
            </span>
            <div>
              <h2 className="font-display text-lg font-extrabold">Ajak teman, dapat bonus</h2>
              <p className="text-sm text-[var(--dim)]">Bonus {fmtRp(ctx.state.settings.referralBonus)} saat temanmu menyelesaikan tugas pertama.</p>
            </div>
          </div>
          <div className="mt-5 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-xl border border-dashed border-[var(--accent)] bg-[var(--soft)] px-4 py-3 text-center font-display text-lg font-extrabold tracking-widest text-[var(--accent)]">
              {user.referralCode}
            </code>
            <button type="button" onClick={copyCode} className="btn-primary shrink-0 !px-4 !py-3" aria-label={link ? "Salin link referral" : "Salin kode referral"}>
              <Copy size={17} /> {link ? "Salin Link" : "Salin"}
            </button>
          </div>
          <button type="button" onClick={() => ctx.go("referral")} className="mt-4 text-sm font-bold text-[var(--accent)]">
            Lihat halaman referral →
          </button>
        </section>

        <section className="card p-6">
          <SectionTitle title="Aktivitas terbaru" />
          {ctx.state.notifications.length ? (
            <ul className="flex flex-col gap-1">
              {ctx.state.notifications.slice(0, 5).map((n) => (
                <li key={n.id} className="flex gap-3 rounded-xl px-2 py-2">
                  <span
                    className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.isRead ? "bg-[var(--border)]" : "grad pulse-dot"}`}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold">{n.title}</p>
                    <p className="text-sm text-[var(--dim)]">{n.body}</p>
                    <p className="text-xs text-[var(--dim)]">{fmtDateTime(n.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--dim)]">Belum ada aktivitas. Mulai tugas pertamamu!</p>
          )}
        </section>
      </div>
    </div>
  );
}

function TasksPage({ ctx }: { ctx: Ctx }) {
  const [platform, setPlatform] = useState<string>("all");
  const [sort, setSort] = useState<string>("popular");
  const query = ctx.search.trim().toLowerCase();
  const filtered = useMemo(() => {
    let list = ctx.state.tasks.filter(
      (t) =>
        (platform === "all" || t.platform === platform) &&
        (!query ||
          t.title.toLowerCase().includes(query) ||
          t.description.toLowerCase().includes(query) ||
          platformMeta(t.platform).label.toLowerCase().includes(query)),
    );
    if (sort === "reward") list = [...list].sort((a, b) => b.reward - a.reward);
    else if (sort === "fastest") list = [...list].sort((a, b) => a.estMinutes - b.estMinutes);
    else list = [...list].sort((a, b) => b.popular - a.popular || b.reward - a.reward);
    return list;
  }, [ctx.state.tasks, platform, query, sort]);

  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Daftar Tugas</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {filtered.length} tugas tersedia. Reward masuk setelah bukti disetujui admin.
      </p>

      <EmailUnverifiedBanner ctx={ctx} />

      {ctx.user &&
        PLATFORMS.some((p) => !activeLinkedAccount(ctx.state, p.id)) && (
          <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
            <p className="max-w-2xl text-sm font-semibold">
              <Link2 size={16} className="mr-1.5 inline text-[var(--accent)]" />
              Tugas hanya bisa dimulai dengan akun yang sudah ditautkan dan
              Disetujui admin. Tautkan akun Instagram, TikTok, YouTube, atau
              Telegram kamu beserta screenshot profilnya.
            </p>
            <button
              type="button"
              onClick={() => ctx.go("linked-accounts")}
              className="btn-primary !py-2"
            >
              Akun Tertaut
            </button>
          </div>
        )}

      {!ctx.user && (
        <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="text-sm font-semibold">Masuk atau daftar dulu untuk mulai mengerjakan tugas.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => ctx.go("login")} className="btn-ghost !py-2">Masuk</button>
            <button type="button" onClick={() => ctx.go("register")} className="btn-primary !py-2">Daftar Gratis</button>
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPlatform("all")}
          className={`chip ${platform === "all" ? "chip-active" : ""}`}
          aria-pressed={platform === "all"}
        >
          Semua
        </button>
        {PLATFORMS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPlatform(p.id)}
            className={`chip ${platform === p.id ? "chip-active" : ""}`}
            aria-pressed={platform === p.id}
          >
            <PlatformIcon platform={p.id} size={15} /> {p.label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
          Urutkan
          <select
            aria-label="Urutkan tugas"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="input !w-auto !py-2 text-sm"
          >
            <option value="popular">Paling populer</option>
            <option value="reward">Reward terbesar</option>
            <option value="fastest">Paling cepat</option>
          </select>
        </label>
      </div>

      {filtered.length ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((task) => (
            <TaskCard key={task.id} ctx={ctx} task={task} />
          ))}
        </div>
      ) : (
        <div className="mt-5">
          <EmptyState
            icon={<Search size={24} />}
            title="Tidak ada tugas yang cocok"
            body="Coba kata kunci atau platform lain."
            action={
              <button
                type="button"
                className="btn-ghost mt-3"
                onClick={() => {
                  setPlatform("all");
                  ctx.setSearch("");
                }}
              >
                Reset filter
              </button>
            }
          />
        </div>
      )}
    </div>
  );
}

function LinkedPlatformCard({
  ctx,
  platform,
}: {
  ctx: Ctx;
  platform: (typeof PLATFORMS)[number];
}) {
  const meta = platformMeta(platform.id);
  const active = activeLinkedAccount(ctx.state, platform.id);
  const latest = latestLinkedAccount(ctx.state, platform.id);
  const pending = latest?.status === "pending" ? latest : undefined;
  const [username, setUsername] = useState("");
  const [proofImage, setProofImage] = useState("");
  const [publicConfirmed, setPublicConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Bukti harus berupa gambar screenshot profil (PNG, JPG, atau WebP).");
      return;
    }
    try {
      setProofImage(await proofImageFileToDataUrl(file));
    } catch {
      setError("Gambar tidak bisa dibaca. Coba screenshot profil lain (PNG/JPG/WebP).");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (username.trim().length < 1) {
      return setError(`Username ${platform.label} wajib diisi.`);
    }
    if (!proofImage) {
      return setError(
        "Unggah bukti screenshot profil akun kamu yang menunjukkan username dan foto profil.",
      );
    }
    if (!publicConfirmed) {
      return setError(
        "Centang konfirmasi \"Akun saya publik, bukan privat\" sebelum mengirim pengajuan penautan. Akun yang ditautkan WAJIB publik (tidak privat). Akun privat akan langsung ditolak.",
      );
    }
    setBusy(true);
    setError("");
    const result = await ctx.run(() =>
      api.submitLinkedAccount({
        token: ctx.token,
        platform: platform.id,
        username: username.trim(),
        proofImage,
        publicConfirmed: true,
      }),
    );
    setBusy(false);
    if (result.success) {
      setUsername("");
      setProofImage("");
      setPublicConfirmed(false);
    } else {
      setError(result.message);
    }
  }

  return (
    <section className="card p-5 sm:p-6" aria-label={`Akun ${platform.label} tertaut`}>
      <div className="flex items-start justify-between gap-3">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{ background: meta.soft, color: meta.color }}
        >
          <PlatformIcon platform={platform.id} size={24} />
        </span>
        <LinkedStatusBadge
          status={active ? "approved" : (latest?.status ?? "none")}
        />
      </div>
      <h2 className="mt-3 font-display text-lg font-extrabold">{platform.label}</h2>
      {active ? (
        <p className="mt-1 text-sm text-[var(--dim)]">
          Akun tertaut:{" "}
          <strong className="text-[var(--text)]">@{active.username}</strong> — kamu
          bisa memulai tugas {platform.label} dengan akun ini.
        </p>
      ) : pending ? (
        <p className="mt-1 text-sm text-[var(--dim)]">
          Akun <strong className="text-[var(--text)]">@{pending.username}</strong>{" "}
          sedang Menunggu Verifikasi admin. Tugas {platform.label} bisa dimulai
          setelah disetujui.
        </p>
      ) : latest?.status === "rejected" ? (
        <p className="mt-1 text-sm text-[var(--dim)]">
          Penautan @{latest.username} ditolak admin
          {latest.adminNote ? `: ${latest.adminNote}` : ""}
          {latest.adminNote.startsWith("Akun privat")
            ? ". Tautkan ulang setelah akunmu publik."
            : ". Tautkan ulang dengan screenshot profil yang benar."}
        </p>
      ) : (
        <p className="mt-1 text-sm text-[var(--dim)]">
          Belum ada akun {platform.label} tertaut. Tautkan akunmu dan tunggu
          persetujuan admin sebelum memulai tugas {platform.label}.
        </p>
      )}
      {active && pending && (
        <p className="mt-2 rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
          Penggantian ke @{pending.username} sedang Menunggu Verifikasi. Akun
          @{active.username} tetap bisa dipakai sampai penggantian disetujui.
        </p>
      )}

      {!pending && (
        <form onSubmit={submit} className="mt-4">
          <label
            htmlFor={`linked-username-${platform.id}`}
            className="mb-1.5 block text-sm font-bold"
          >
            {platform.id === "youtube"
              ? "Handle channel YouTube kamu"
              : `Username ${platform.label} kamu`}
          </label>
          <input
            id={`linked-username-${platform.id}`}
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={
              platform.id === "youtube" ? "@namachannel" : "@username"
            }
            autoComplete="off"
            {...FIELDS.submitLinkedAccount.username}
          />
          <label
            htmlFor={`linked-proof-${platform.id}`}
            className="mb-1.5 mt-4 block text-sm font-bold"
          >
            Bukti screenshot profil
          </label>
          <p className="mb-2 text-sm text-[var(--dim)]">
            Unggah screenshot halaman profil akun {platform.label} kamu yang
            menunjukkan username dan foto profil, sebagai bukti akun itu milikmu.
          </p>
          <input
            id={`linked-proof-${platform.id}`}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="input"
            aria-label={`Unggah screenshot profil ${platform.label}`}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          {proofImage && (
            <div className="mt-3">
              <ProofScreenshot
                src={proofImage}
                alt={`Screenshot profil ${platform.label} yang akan dikirim`}
              />
              <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
                Ketuk gambar untuk memperbesar. Pastikan username terlihat jelas.
              </p>
            </div>
          )}
          <p className="mt-4 rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
            Akun yang ditautkan WAJIB publik (tidak privat). Akun privat akan
            langsung ditolak.
            {platform.id === "telegram"
              ? " Untuk Telegram, akun/kanal harus bisa dilihat publik."
              : ""}
          </p>
          <label
            htmlFor={`linked-public-${platform.id}`}
            className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm font-semibold"
          >
            <input
              id={`linked-public-${platform.id}`}
              type="checkbox"
              aria-label={`Akun saya publik, bukan privat (${platform.label})`}
              checked={publicConfirmed}
              onChange={(e) => setPublicConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#f72585]"
            />
            <span>Akun saya publik, bukan privat</span>
          </label>
          {error && (
            <p
              role="alert"
              className="mt-3 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400"
            >
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary mt-4 w-full !py-3">
            <Upload size={16} />
            {busy
              ? "Mengirim…"
              : active
                ? `Ganti Akun ${platform.label}`
                : latest?.status === "rejected"
                  ? `Tautkan Ulang Akun ${platform.label}`
                  : `Tautkan Akun ${platform.label}`}
          </button>
          {active && (
            <p className="mt-2 text-center text-xs text-[var(--dim)]">
              Akun pengganti harus diverifikasi admin lagi sebelum bisa dipakai.
            </p>
          )}
        </form>
      )}
    </section>
  );
}

function LinkedAccountsPage({ ctx }: { ctx: Ctx }) {
  const history = ctx.state.linkedAccounts;
  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Akun Tertaut</h1>
      <p className="mt-1 max-w-3xl text-sm text-[var(--dim)]">
        Sebelum memulai tugas di sebuah platform, kamu wajib menautkan akun
        platform itu ke SocialBoost dan menunggu persetujuan admin. Isi username
        akunmu dan unggah screenshot profilnya sebagai bukti akun itu milikmu.
        Setiap platform ditautkan terpisah.
      </p>
      <p
        role="note"
        className="mt-4 max-w-3xl rounded-2xl bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-600 dark:text-amber-400"
      >
        Syarat wajib: Akun yang ditautkan WAJIB publik (tidak privat). Akun
        privat akan langsung ditolak. Berlaku untuk Instagram, TikTok,
        YouTube, dan Telegram — untuk Telegram, akun/kanal harus bisa dilihat
        publik.
      </p>
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {PLATFORMS.map((platform) => (
          <LinkedPlatformCard key={platform.id} ctx={ctx} platform={platform} />
        ))}
      </div>

      <section className="card mt-6 p-5 sm:p-6">
        <SectionTitle title="Riwayat penautan akun" />
        {history.length ? (
          <ul className="flex flex-col gap-3">
            {history.map((row) => {
              const meta = platformMeta(row.platform);
              return (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--border)] p-4"
                >
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                    style={{ background: meta.soft, color: meta.color }}
                  >
                    <PlatformIcon platform={row.platform} size={21} />
                  </span>
                  <div className="min-w-[180px] flex-1">
                    <p className="font-display font-bold">
                      {meta.label} · @{row.username}
                    </p>
                    <p className="text-sm text-[var(--dim)]">
                      Diajukan {fmtDateTime(row.createdAt)}
                      {row.reviewedAt
                        ? ` · ditinjau ${fmtDateTime(row.reviewedAt)}`
                        : ""}
                      {row.adminNote ? ` · catatan admin: ${row.adminNote}` : ""}
                    </p>
                  </div>
                  <LinkedStatusBadge status={row.status} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            Belum ada pengajuan penautan akun. Tautkan akun pertamamu di atas.
          </p>
        )}
      </section>
    </div>
  );
}

function MyTasksPage({ ctx }: { ctx: Ctx }) {
  const [filter, setFilter] = useState<string>("all");
  const taskById = new Map(ctx.state.tasks.map((t) => [t.id, t]));
  // Include tasks that may have been deactivated via admin allTasks when available.
  for (const t of ctx.state.admin?.allTasks ?? []) taskById.set(t.id, t);
  const rows = ctx.state.completions.filter((c) => filter === "all" || c.status === filter);
  const filters = [
    { id: "all", label: "Semua" },
    { id: "in_progress", label: "Dikerjakan" },
    { id: "submitted", label: "Pending" },
    { id: "approved", label: "Approved" },
    { id: "rejected", label: "Rejected" },
  ];

  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Tugas Saya</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Riwayat tugas kamu: Pending menunggu tinjauan, Approved reward sudah masuk, Rejected bisa dikerjakan ulang.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`chip ${filter === f.id ? "chip-active" : ""}`}
            aria-pressed={filter === f.id}
          >
            {f.label}
          </button>
        ))}
      </div>
      {rows.length ? (
        <div className="mt-5 flex flex-col gap-3">
          {rows.map((c) => {
            const task = taskById.get(c.taskId);
            const meta = platformMeta(task?.platform ?? c.platform);
            return (
              <article key={c.id} className="card flex flex-wrap items-center gap-4 p-5">
                <span
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
                  style={{ background: meta.soft, color: meta.color }}
                >
                  <PlatformIcon platform={task?.platform ?? c.platform} size={24} />
                </span>
                <div className="min-w-[180px] flex-1">
                  <h3 className="font-display font-bold">{task?.title ?? c.taskTitle}</h3>
                  <p className="text-sm text-[var(--dim)]">
                    {meta.label} · dimulai {fmtDate(c.createdAt)}
                    {c.submittedAt ? ` · bukti dikirim ${fmtDateTime(c.submittedAt)}` : ""}
                    {c.reviewedAt ? ` · ditinjau ${fmtDateTime(c.reviewedAt)}` : ""}
                    {c.proof ? ` · bukti: ${c.proof}` : ""}
                    {c.linkedUsername ? ` · akun tertaut: @${c.linkedUsername}` : ""}
                    {c.status === "rejected" && c.reviewNote
                      ? ` · alasan penolakan: ${c.reviewNote}`
                      : ""}
                  </p>
                </div>
                <span className="font-display font-extrabold text-[var(--accent)]">{fmtRp(c.reward)}</span>
                <StatusBadge status={c.status} />
                {task && c.status === "in_progress" && (
                  <button type="button" onClick={() => ctx.openTask(task)} className="btn-primary !px-4 !py-2 text-sm">
                    Kirim Bukti
                  </button>
                )}
                {task && c.status === "rejected" && (
                  <button type="button" onClick={() => ctx.openTask(task)} className="btn-ghost !px-4 !py-2 text-sm">
                    Kerjakan Ulang
                  </button>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="mt-5">
          <EmptyState
            icon={<ClipboardCheck size={24} />}
            title="Belum ada tugas di sini"
            body="Ambil tugas pertamamu dari daftar tugas dan mulai kumpulkan reward."
            action={
              <button type="button" onClick={() => ctx.go("tasks")} className="btn-primary mt-3">
                Lihat Daftar Tugas
              </button>
            }
          />
        </div>
      )}
    </div>
  );
}

function WalletPage({ ctx }: { ctx: Ctx }) {
  const user = ctx.user as AppUser;
  const pendingWithdraw = ctx.state.withdrawals
    .filter((w) => w.status === "pending" || w.status === "processing")
    .reduce((sum, w) => sum + w.amount, 0);
  const pendingReward = ctx.state.completions
    .filter((c) => c.status === "submitted")
    .reduce((sum, c) => sum + c.reward, 0);
  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Wallet</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Saldo dan riwayat reward kamu dalam satu tempat.</p>

      <section className="grad relative mt-6 overflow-hidden rounded-[28px] p-6 text-white shadow-xl sm:p-8">
        <div className="absolute -right-10 -top-10 h-44 w-44 rounded-full bg-white/10" aria-hidden />
        <div className="relative">
          <p className="text-sm font-semibold text-white/85">Saldo tersedia</p>
          <p className="mt-1 font-display text-4xl font-extrabold sm:text-5xl">{fmtRp(user.balance)}</p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => ctx.go("withdraw")}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-extrabold text-[#c2187a] transition hover:-translate-y-0.5"
            >
              <ArrowDownToLine size={16} /> Tarik Saldo
            </button>
            <button
              type="button"
              onClick={() => ctx.go("transactions")}
              className="inline-flex items-center gap-2 rounded-xl border border-white/50 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
            >
              <ReceiptText size={16} /> Riwayat Transaksi
            </button>
          </div>
        </div>
      </section>

      <section className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { icon: <TrendingUp size={19} />, value: fmtRp(user.totalEarned), label: "Total pendapatan" },
          { icon: <Clock size={19} />, value: fmtRp(pendingReward), label: "Reward tertunda (Pending)" },
          { icon: <ArrowDownToLine size={19} />, value: fmtRp(pendingWithdraw), label: "Penarikan Pending/Processing" },
        ].map((s) => (
          <div key={s.label} className="card p-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
              {s.icon}
            </span>
            <p className="mt-3 font-display text-lg font-extrabold">{s.value}</p>
            <p className="text-sm text-[var(--dim)]">{s.label}</p>
          </div>
        ))}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle
          title="Transaksi terakhir"
          action={
            <button type="button" onClick={() => ctx.go("transactions")} className="text-sm font-bold text-[var(--accent)]">
              Lihat semua →
            </button>
          }
        />
        {ctx.state.transactions.length ? (
          <div className="divide-y divide-[var(--border)]">
            {ctx.state.transactions.slice(0, 6).map((tx) => (
              <TxRow key={tx.id} tx={tx} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--dim)]">Belum ada transaksi. Selesaikan tugas pertamamu untuk mulai.</p>
        )}
      </section>
    </div>
  );
}

const WITHDRAW_METHODS = [
  { id: "dana", label: "DANA", hint: "Nomor HP terdaftar DANA", icon: <Smartphone size={20} /> },
  { id: "ovo", label: "OVO", hint: "Nomor HP terdaftar OVO", icon: <Smartphone size={20} /> },
  { id: "gopay", label: "GoPay", hint: "Nomor HP terdaftar GoPay", icon: <Smartphone size={20} /> },
  { id: "bank", label: "Transfer Bank", hint: "Nomor rekening + nama bank", icon: <Landmark size={20} /> },
] as const;

function WithdrawPage({ ctx }: { ctx: Ctx }) {
  const user = ctx.user as AppUser;
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<(typeof WITHDRAW_METHODS)[number]["id"]>("dana");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amountNum = Number(amount.replace(/[^0-9]/g, "")) || 0;
  const minWithdraw = ctx.state.settings.minWithdraw;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!user.emailVerified)
      return setError(
        "Email belum terverifikasi. Akun yang belum terverifikasi tidak bisa menarik saldo. Minta admin memverifikasi email kamu lewat Dukungan/Telegram.",
      );
    if (amountNum < minWithdraw) return setError(`Penarikan minimal ${fmtRp(minWithdraw)}.`);
    if (amountNum > user.balance) return setError("Saldo tidak cukup untuk penarikan ini.");
    if (accountName.trim().length < 2) return setError("Nama pemilik akun wajib diisi.");
    if (accountNumber.trim().length < 5) return setError("Nomor akun minimal 5 karakter.");
    setBusy(true);
    const result = await ctx.run(() =>
      api.requestWithdraw({
        token: ctx.token,
        amount: amountNum,
        method,
        accountName: accountName.trim(),
        accountNumber: accountNumber.trim(),
      }),
    );
    setBusy(false);
    if (result.success) {
      setAmount("");
      setAccountNumber("");
    } else {
      setError(result.message);
    }
  }

  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Withdraw</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Tarik saldo ke e-wallet atau bank. Minimal {fmtRp(minWithdraw)}, diproses manual oleh admin (Pending → Processing → Completed).
      </p>

      <EmailUnverifiedBanner ctx={ctx} />

      <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_380px]">
        <form onSubmit={submit} className="card p-6 sm:p-7">
          <div className="flex items-center justify-between rounded-2xl bg-[var(--soft)] px-5 py-4">
            <span className="text-sm font-bold">Saldo tersedia</span>
            <span className="font-display text-xl font-extrabold text-[var(--accent)]">{fmtRp(user.balance)}</span>
          </div>

          <label htmlFor="wd-amount" className="mb-1.5 mt-6 block text-sm font-bold">
            Jumlah penarikan (Rp)
          </label>
          <input
            id="wd-amount"
            inputMode="numeric"
            className="input font-display text-lg font-bold"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ""))}
            placeholder="Contoh: 25000"
            {...FIELDS.requestWithdraw.amount} type="text"
          />
          <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
            Minimal penarikan {fmtRp(minWithdraw)}.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {[minWithdraw, minWithdraw * 2, 50000, 100000].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(String(v))}
                className={`chip ${amountNum === v ? "chip-active" : ""}`}
                aria-pressed={amountNum === v}
              >
                {fmtRp(v)}
              </button>
            ))}
            <button type="button" onClick={() => setAmount(String(user.balance))} className="chip">
              Semua saldo
            </button>
          </div>

          <p className="mb-2 mt-6 text-sm font-bold">Metode penarikan</p>
          <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Metode penarikan">
            {WITHDRAW_METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`flex items-center gap-3 rounded-2xl border-2 p-4 text-left transition ${
                  method === m.id
                    ? "border-[var(--accent)] bg-[var(--soft)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]"
                }`}
              >
                <span className="text-[var(--accent)]">{m.icon}</span>
                <span>
                  <span className="block font-display text-sm font-extrabold">{m.label}</span>
                  <span className="block text-xs text-[var(--dim)]">{m.hint}</span>
                </span>
              </button>
            ))}
          </div>

          <label htmlFor="wd-name" className="mb-1.5 mt-6 block text-sm font-bold">
            Nama pemilik akun
          </label>
          <input
            id="wd-name"
            className="input"
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
            placeholder="Sesuai nama di e-wallet / bank"
            {...FIELDS.requestWithdraw.accountName}
          />
          <label htmlFor="wd-number" className="mb-1.5 mt-4 block text-sm font-bold">
            {method === "bank" ? "Nomor rekening (tulis nama bank juga)" : "Nomor HP tujuan"}
          </label>
          <input
            id="wd-number"
            className="input"
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
            placeholder={method === "bank" ? "Contoh: BCA 1234567890" : "Contoh: 081234567890"}
            {...FIELDS.requestWithdraw.accountNumber}
          />

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary mt-6 w-full !py-3.5 text-base">
            {busy ? "Mengajukan…" : "Ajukan Penarikan"}
          </button>
          <p className="mt-3 text-center text-xs text-[var(--dim)]">
            Saldo ditahan saat pengajuan dan kembali otomatis jika ditolak admin.
          </p>
        </form>

        <section className="card h-fit p-6">
          <SectionTitle title="Riwayat penarikan" />
          {ctx.state.withdrawals.length ? (
            <ul className="flex flex-col gap-3">
              {ctx.state.withdrawals.map((w) => (
                <li key={w.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-extrabold">{fmtRp(w.amount)}</span>
                    <StatusBadge status={w.status} />
                  </div>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {w.method.toUpperCase()} · {w.accountNumber}
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    a.n. {w.accountName} · {fmtDateTime(w.createdAt)}
                  </p>
                  <TransferProofView proof={w.transferProof} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--dim)]">Belum ada penarikan. Kumpulkan saldo sampai {fmtRp(minWithdraw)} untuk penarikan pertama.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function ReferralPage({ ctx }: { ctx: Ctx }) {
  const user = ctx.user as AppUser;
  const bonusTotal = ctx.state.transactions
    .filter((t) => t.type === "referral")
    .reduce((sum, t) => sum + t.amount, 0);
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(user.referralCode);
      setCopied(true);
      ctx.toast("Kode referral disalin.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      ctx.toast(`Kode referral kamu: ${user.referralCode}`);
    }
  }

  const link = referralLink(ctx.state.settings.publicBaseUrl, user.referralCode);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      ctx.toast("Link referral disalin.");
    } catch {
      ctx.toast(`Link referral kamu: ${link}`);
    }
  }

  async function copyInvite() {
    const text = link
      ? `Gabung SocialBoost dan kerjakan tugas Instagram, TikTok, YouTube, dan Telegram untuk dapat reward. Daftar lewat link saya: ${link}`
      : `Gabung SocialBoost dan kerjakan tugas Instagram, TikTok, YouTube, dan Telegram untuk dapat reward. Daftar pakai kode referral saya: ${user.referralCode}`;
    try {
      await navigator.clipboard.writeText(text);
      ctx.toast("Teks undangan referral disalin.");
    } catch {
      ctx.toast(text);
    }
  }

  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Referral</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Ajak teman bergabung dan dapatkan bonus untuk setiap teman aktif.</p>

      <section className="grad mt-6 rounded-[28px] p-6 text-white shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-white/85">Kode referral kamu</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <code className="rounded-2xl border border-dashed border-white/60 bg-white/15 px-6 py-3.5 font-display text-2xl font-extrabold tracking-[0.2em]">
            {user.referralCode}
          </code>
          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-[#c2187a] transition hover:-translate-y-0.5"
          >
            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Tersalin" : "Salin Kode"}
          </button>
          <button
            type="button"
            onClick={copyInvite}
            className="inline-flex items-center gap-2 rounded-xl border border-white/60 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/10"
          >
            <Users size={16} /> Salin Teks Undangan
          </button>
        </div>
        {link ? (
          <div className="mt-4">
            <p className="text-sm font-semibold text-white/85">Link referral kamu</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <code className="max-w-full break-all rounded-2xl border border-dashed border-white/60 bg-white/15 px-4 py-3 text-sm font-bold">
                {link}
              </code>
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-[#c2187a] transition hover:-translate-y-0.5"
              >
                <Copy size={16} /> Salin Link Referral
              </button>
            </div>
            <p className="mt-2 text-xs font-semibold text-white/75">
              Teman yang membuka link ini langsung diarahkan ke halaman registrasi dengan kode kamu terisi otomatis.
            </p>
          </div>
        ) : (
          <p className="mt-4 max-w-lg rounded-2xl bg-white/15 px-4 py-3 text-sm font-semibold text-white/90">
            Link referral belum aktif karena website belum punya URL publik. Setelah admin mengisi URL
            publik di Panel Admin, link unik kamu muncul di sini. Sementara ini bagikan kode di atas.
          </p>
        )}
        <p className="mt-4 max-w-lg text-sm text-white/85">
          Temanmu memasukkan kode ini saat mendaftar. Begitu tugas pertamanya disetujui admin,
          kamu menerima bonus <strong className="text-white">{fmtRp(ctx.state.settings.referralBonus)}</strong> langsung ke saldo.
          Bonus cair sekali per teman dan hanya setelah tugas pertamanya Approved, jadi referral palsu tidak menghasilkan apa-apa.
        </p>
      </section>

      <section className="mt-5 grid grid-cols-2 gap-3">
        <div className="card p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
            <Users size={19} />
          </span>
          <p className="mt-3 font-display text-lg font-extrabold">{ctx.state.referrals.length} teman</p>
          <p className="text-sm text-[var(--dim)]">Bergabung dengan kodemu</p>
        </div>
        <div className="card p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
            <Gift size={19} />
          </span>
          <p className="mt-3 font-display text-lg font-extrabold">{fmtRp(bonusTotal)}</p>
          <p className="text-sm text-[var(--dim)]">Total bonus referral</p>
        </div>
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle title="Teman yang bergabung" />
        {ctx.state.referrals.length ? (
          <ul className="divide-y divide-[var(--border)]">
            {ctx.state.referrals.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <span className="grad flex h-10 w-10 items-center justify-center rounded-full font-display text-sm font-extrabold text-white">
                  {r.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="flex-1">
                  <p className="text-sm font-bold">{r.name}</p>
                  <p className="text-xs text-[var(--dim)]">Bergabung {fmtDate(r.createdAt)}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                    r.bonusPaid
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {r.bonusPaid ? "Bonus cair" : "Belum aktif"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            Belum ada teman yang bergabung. Bagikan kode <strong>{user.referralCode}</strong> ke teman-temanmu.
          </p>
        )}
      </section>
    </div>
  );
}

function ProfilePage({ ctx, onLogout }: { ctx: Ctx; onLogout: () => void }) {
  const user = ctx.user as AppUser;
  const lvl = levelOf(user.xp);
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return ctx.toast("Nama minimal 2 karakter.", "error");
    setBusy(true);
    await ctx.run(() => api.updateProfile({ token: ctx.token, name: name.trim() }));
    setBusy(false);
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) return ctx.toast("Kata sandi baru minimal 8 karakter.", "error");
    setBusy(true);
    const result = await ctx.run(() =>
      api.changePassword({ token: ctx.token, currentPassword, newPassword }),
    );
    setBusy(false);
    if (result.success) {
      setCurrentPassword("");
      setNewPassword("");
    }
  }

  const menu: Array<{ page: Page; label: string; icon: ReactNode }> = [
    { page: "linked-accounts", label: "Akun Tertaut", icon: <Link2 size={18} /> },
    { page: "withdraw", label: "Withdraw", icon: <ArrowDownToLine size={18} /> },
    { page: "referral", label: "Referral", icon: <Users size={18} /> },
    { page: "transactions", label: "Riwayat Transaksi", icon: <ReceiptText size={18} /> },
    { page: "support", label: "Dukungan", icon: <LifeBuoy size={18} /> },
    { page: "guide", label: "Panduan", icon: <BookOpen size={18} /> },
    { page: "faq", label: "Tanya Jawab (FAQ)", icon: <CircleQuestionMark size={18} /> },
    { page: "terms", label: "Aturan", icon: <ShieldCheck size={18} /> },
  ];
  if (user.role === "admin") {
    menu.unshift({ page: "admin", label: "Panel Admin", icon: <ShieldCheck size={18} /> });
  }

  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Profil</h1>

      <section className="card mt-6 flex flex-wrap items-center gap-5 p-6 sm:p-7">
        <span className="grad flex h-20 w-20 items-center justify-center rounded-[24px] font-display text-3xl font-extrabold text-white shadow-lg">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-[200px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-xl font-extrabold">{user.name}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-extrabold text-[var(--accent)]">
              <Trophy size={12} /> Level {lvl.level}
            </span>
            {user.role === "admin" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-1 text-xs font-extrabold text-violet-600 dark:text-violet-400">
                <ShieldCheck size={12} /> Admin
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold ${
                user.emailVerified
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              }`}
            >
              <Mail size={12} /> {user.emailVerified ? "Email terverifikasi" : "Email belum terverifikasi"}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-[var(--dim)]">{user.email}</p>
          <p className="text-sm text-[var(--dim)]">
            Bergabung {fmtDate(user.createdAt)} · Kode referral {user.referralCode}
          </p>
          <div className="mt-3 max-w-sm">
            <div className="mb-1.5 flex justify-between text-xs font-bold text-[var(--dim)]">
              <span>
                {lvl.into}/{lvl.span} XP ke Level {lvl.level + 1}
              </span>
              <span>{lvl.pct}%</span>
            </div>
            <ProgressBar pct={lvl.pct} />
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold text-[var(--dim)]">Saldo</p>
          <p className="font-display text-2xl font-extrabold text-[var(--accent)]">{fmtRp(user.balance)}</p>
        </div>
      </section>

      <EmailUnverifiedBanner ctx={ctx} />

      <nav className="card mt-5 divide-y divide-[var(--border)] p-2 lg:hidden" aria-label="Menu akun">
        {menu.map((item) => (
          <button
            key={item.page}
            type="button"
            onClick={() => ctx.go(item.page)}
            className="flex w-full items-center gap-3 rounded-xl px-4 py-3.5 text-left font-semibold transition hover:bg-[var(--soft)]"
          >
            <span className="text-[var(--accent)]">{item.icon}</span>
            <span className="flex-1">{item.label}</span>
            {item.page === "admin" && (
              <CountBadge count={ctx.state.admin?.alerts.total ?? 0} />
            )}
            <ArrowRight size={16} className="text-[var(--dim)]" />
          </button>
        ))}
      </nav>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <form onSubmit={saveName} className="card p-6">
          <h2 className="font-display text-lg font-extrabold">Ubah nama</h2>
          <label htmlFor="profile-name" className="mb-1.5 mt-4 block text-sm font-bold">
            Nama lengkap
          </label>
          <input
            id="profile-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            {...FIELDS.updateProfile.name}
          />
          <button type="submit" disabled={busy} className="btn-primary mt-4">
            Simpan Nama
          </button>
        </form>

        <form onSubmit={savePassword} className="card p-6">
          <h2 className="font-display text-lg font-extrabold">Ganti kata sandi</h2>
          <label htmlFor="profile-current" className="mb-1.5 mt-4 block text-sm font-bold">
            Kata sandi saat ini
          </label>
          <input
            id="profile-current"
            type="password"
            className="input"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            {...FIELDS.changePassword.currentPassword}
            autoComplete="current-password"
          />
          <label htmlFor="profile-new" className="mb-1.5 mt-4 block text-sm font-bold">
            Kata sandi baru
          </label>
          <input
            id="profile-new"
            type="password"
            className="input"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min. 8 karakter, huruf + angka"
            {...FIELDS.changePassword.newPassword}
            autoComplete="new-password"
          />
          <button type="submit" disabled={busy} className="btn-primary mt-4">
            Ganti Kata Sandi
          </button>
        </form>
      </div>

      <button
        type="button"
        onClick={onLogout}
        className="mt-6 inline-flex items-center gap-2 rounded-2xl border border-rose-500/40 px-5 py-3 font-bold text-rose-500 transition hover:bg-rose-500/10"
      >
        <LogOut size={17} /> Keluar dari Akun
      </button>
    </div>
  );
}

function TransactionsPage({ ctx }: { ctx: Ctx }) {
  const [filter, setFilter] = useState("all");
  const rows = ctx.state.transactions.filter((t) => filter === "all" || t.type === filter);
  const filters = [
    { id: "all", label: "Semua" },
    { id: "reward", label: "Reward" },
    { id: "withdraw", label: "Penarikan" },
    { id: "referral", label: "Referral" },
    { id: "refund", label: "Pengembalian" },
  ];
  return (
    <div className="fade-up">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Riwayat Transaksi</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Semua pergerakan saldo di dompet kamu.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`chip ${filter === f.id ? "chip-active" : ""}`}
            aria-pressed={filter === f.id}
          >
            {f.label}
          </button>
        ))}
      </div>
      {ctx.state.withdrawals.some((w) => w.transferProof) && (
        <section className="card mt-5 p-6" aria-label="Bukti transfer penarikan">
          <SectionTitle title="Bukti transfer penarikan" />
          <ul className="flex flex-col gap-3">
            {ctx.state.withdrawals
              .filter((w) => w.transferProof)
              .map((w) => (
                <li key={w.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-extrabold">
                      {fmtRp(w.amount)} ke {w.method.toUpperCase()}
                    </span>
                    <StatusBadge status={w.status} />
                  </div>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {w.accountNumber} a.n. {w.accountName} · {fmtDateTime(w.createdAt)}
                  </p>
                  <TransferProofView proof={w.transferProof} />
                </li>
              ))}
          </ul>
        </section>
      )}
      {rows.length ? (
        <section className="card mt-5 px-6 py-2">
          <div className="divide-y divide-[var(--border)]">
            {rows.map((tx) => (
              <TxRow key={tx.id} tx={tx} />
            ))}
          </div>
        </section>
      ) : (
        <div className="mt-5">
          <EmptyState
            icon={<ReceiptText size={24} />}
            title="Belum ada transaksi"
            body="Reward dari tugas yang disetujui akan tercatat di sini."
            action={
              <button type="button" onClick={() => ctx.go("tasks")} className="btn-primary mt-3">
                Lihat Daftar Tugas
              </button>
            }
          />
        </div>
      )}
    </div>
  );
}

function GuidePage({ ctx }: { ctx: Ctx }) {
  const steps = [
    {
      title: "1. Buat akun dan masuk",
      body: "Daftar dengan nama, email, dan kata sandi. Bila punya kode referral teman, masukkan saat mendaftar agar bonus referral tercatat.",
    },
    {
      title: "2. Tautkan akun media sosialmu",
      body: "Di halaman Akun Tertaut, tautkan akun Instagram, TikTok, YouTube, dan/atau Telegram kamu: isi username dan unggah screenshot profil yang menunjukkan username dan foto profil. Akun yang ditautkan WAJIB publik (tidak privat) — akun privat akan langsung ditolak; untuk Telegram, akun/kanal harus bisa dilihat publik. Tugas di sebuah platform hanya bisa dimulai setelah penautan akun platform itu Disetujui admin.",
    },
    {
      title: "3. Pilih dan kerjakan tugas",
      body: "Buka Daftar Tugas, pilih tugas Instagram, TikTok, YouTube, atau Telegram, lalu ikuti instruksi dan tautan tujuannya dengan akun tertaut yang sudah disetujui.",
    },
    {
      title: "4. Kirim bukti pengerjaan",
      body: "Kirim bukti yang mencantumkan username akun tertautmu. Status tugas menjadi Pending sampai admin memeriksa bukti tersebut dan mencocokkannya dengan akun tertautmu.",
    },
    {
      title: "5. Terima reward dan tarik saldo",
      body: `Bila bukti disetujui, reward masuk ke Wallet. Penarikan dapat diajukan mulai ${fmtRp(ctx.state.settings.minWithdraw)} ke DANA, OVO, GoPay, atau bank dan diproses manual oleh admin.`,
    },
  ];
  return (
    <div className="fade-up mx-auto max-w-4xl">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Panduan</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cara memakai SocialBoost sebagai pekerja maupun pengiklan.
      </p>

      <section className="mt-7 grid gap-4 sm:grid-cols-2" aria-label="Panduan pekerja">
        {steps.map((step) => (
          <article key={step.title} className="card p-6">
            <h2 className="font-display text-lg font-extrabold">{step.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{step.body}</p>
          </article>
        ))}
      </section>

      <section className="card mt-6 p-6 sm:p-7">
        <h2 className="font-display text-xl font-extrabold">Panduan pengiklan</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Beralih ke sisi Pengiklan, pilih platform dan layanan, masukkan link target serta
          jumlahnya, lalu checkout. Harga dihitung otomatis. Pembayaran manual lewat DANA,
          GoPay, OVO, bank, atau QRIS harus diverifikasi admin sebelum pesanan diproses;
          status pesanan dapat dilihat di halaman Kampanye.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" onClick={() => ctx.go(ctx.user ? "tasks" : "register")} className="btn-primary">
            <ListTodo size={17} /> {ctx.user ? "Lihat Daftar Tugas" : "Daftar Gratis"}
          </button>
          <button type="button" onClick={() => ctx.go(ctx.user ? "campaigns" : "faq")} className="btn-ghost">
            <Megaphone size={17} /> {ctx.user ? "Pesan Layanan" : "Tanya Jawab (FAQ)"}
          </button>
          <button type="button" onClick={() => ctx.go("support")} className="btn-ghost">
            <LifeBuoy size={17} /> Dukungan
          </button>
        </div>
      </section>
    </div>
  );
}

function FaqPage({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="fade-up mx-auto max-w-3xl">
      <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Pertanyaan yang Sering Ditanya</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Hal-hal penting tentang tugas, reward, dan penarikan di SocialBoost.</p>
      <div className="mt-7 flex flex-col gap-3">
        {faqs(ctx.state.settings.minWithdraw, ctx.state.settings.referralBonus).map((item, i) => {
          const isOpen = open === i;
          return (
            <div key={item.q} className="card overflow-hidden">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? -1 : i)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left font-display font-bold"
              >
                {item.q}
                <ChevronDown
                  size={19}
                  className={`shrink-0 text-[var(--accent)] transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
              </button>
              {isOpen && <p className="fade-up px-6 pb-6 text-sm leading-relaxed text-[var(--dim)]">{item.a}</p>}
            </div>
          );
        })}
      </div>
      <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 p-6">
        <p className="font-semibold">Masih ada pertanyaan lain?</p>
        <div className="flex flex-wrap gap-3">
          <TelegramSupportButton url={ctx.state.settings.supportTelegramUrl} />
          <button type="button" onClick={() => ctx.go("support")} className="btn-primary">
            <LifeBuoy size={17} /> Hubungi Dukungan
          </button>
        </div>
      </div>
    </div>
  );
}

const TICKET_CATEGORIES = [
  { id: "akun", label: "Akun & kata sandi" },
  { id: "tugas", label: "Tugas & bukti" },
  { id: "saldo", label: "Saldo & penarikan" },
  { id: "pengiklan", label: "Pengiklan & pesanan" },
  { id: "pembayaran", label: "Pembayaran" },
  { id: "lainnya", label: "Lainnya" },
] as const;

type TicketCategory = (typeof TICKET_CATEGORIES)[number]["id"];

function ticketCategoryLabel(category: string): string {
  return TICKET_CATEGORIES.find((c) => c.id === category)?.label ?? "Lainnya";
}

// Official Telegram support button. Rendered only when admin has filled in
// the Telegram link/username in Panel Admin (default empty = hidden).
function TelegramSupportButton({ url }: { url: string }) {
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#229ED9] px-5 py-3 font-bold text-white shadow-lg shadow-[#229ED9]/25 transition hover:-translate-y-0.5"
    >
      <Send size={17} /> Chat Telegram
    </a>
  );
}

function SupportHelpLinks({ ctx }: { ctx: Ctx }) {
  const links: Array<{ page: Page; label: string; body: string; icon: ReactNode }> = [
    {
      page: "guide",
      label: "Panduan",
      body: "Cara mengerjakan tugas, menerima reward, dan memesan layanan.",
      icon: <BookOpen size={20} />,
    },
    {
      page: "faq",
      label: "Tanya Jawab (FAQ)",
      body: "Jawaban cepat untuk pertanyaan yang paling sering ditanyakan.",
      icon: <CircleQuestionMark size={20} />,
    },
    {
      page: "terms",
      label: "Aturan",
      body: "Syarat & Ketentuan penggunaan SocialBoost.",
      icon: <ShieldCheck size={20} />,
    },
  ];
  return (
    <nav className="mt-6 grid gap-3 sm:grid-cols-3" aria-label="Menu bantuan">
      {links.map((link) => (
        <button
          key={link.page}
          type="button"
          onClick={() => ctx.go(link.page)}
          className="card p-5 text-left transition hover:-translate-y-0.5 hover:border-[var(--accent)]"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
            {link.icon}
          </span>
          <span className="mt-3 block font-display font-extrabold">{link.label}</span>
          <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">{link.body}</span>
        </button>
      ))}
    </nav>
  );
}

function TicketConversation({
  ctx,
  ticket,
  adminView = false,
  embedded = false,
  onBack,
}: {
  ctx: Ctx;
  ticket: SupportTicket;
  adminView?: boolean;
  embedded?: boolean;
  onBack?: () => void;
}) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submitReply(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (reply.trim().length < 2) return setError("Balasan minimal 2 karakter.");
    setBusy(true);
    const result = await ctx.run(() =>
      api.replyTicket({ token: ctx.token, ticketId: ticket.id, body: reply.trim() }),
    );
    setBusy(false);
    if (result.success) {
      setReply("");
    } else {
      setError(result.message);
    }
  }

  return (
    <section
      className={embedded ? "" : "card p-5 sm:p-7"}
      aria-label={`Percakapan tiket ${ticket.subject}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-[var(--accent)] hover:underline"
            >
              <ArrowLeft size={16} /> Kembali ke daftar tiket
            </button>
          )}
          <h2 className="font-display text-xl font-extrabold leading-snug">{ticket.subject}</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {ticketCategoryLabel(ticket.category)}
            {adminView ? ` · ${ticket.name} (${ticket.email})` : ""} · Dibuat{" "}
            {fmtDateTime(ticket.createdAt)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <StatusBadge status={ticket.status} />
          {adminView && ticket.status !== "closed" && (
            <button
              type="button"
              className="btn-ghost !px-3.5 !py-2 text-sm"
              onClick={() => ctx.run(() => api.adminCloseTicket({ token: ctx.token, ticketId: ticket.id }))}
            >
              Tutup Tiket
            </button>
          )}
          {adminView && ticket.status === "closed" && (
            <button
              type="button"
              className="btn-ghost !px-3.5 !py-2 text-sm"
              onClick={() => ctx.run(() => api.adminReopenTicket({ token: ctx.token, ticketId: ticket.id }))}
            >
              Buka Kembali
            </button>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-4">
        {ticket.messages.map((message) => {
          const mine = adminView ? message.senderRole === "admin" : message.senderRole === "user";
          return (
            <div key={`${message.id}-${message.createdAt}`} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[88%] rounded-3xl px-4 py-3 sm:max-w-[75%] ${
                  mine
                    ? "grad rounded-br-md text-white"
                    : "rounded-bl-md bg-[var(--soft)] text-[var(--text)]"
                }`}
              >
                <p className={`text-xs font-extrabold ${mine ? "text-white/85" : "text-[var(--accent)]"}`}>
                  {message.senderRole === "admin" ? "Dukungan SocialBoost" : message.senderName}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{message.body}</p>
                <p className={`mt-1.5 text-[11px] ${mine ? "text-white/75" : "text-[var(--dim)]"}`}>
                  {fmtDateTime(message.createdAt)}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {ticket.status === "closed" ? (
        <p className="mt-6 rounded-2xl bg-zinc-500/10 px-4 py-3.5 text-sm font-semibold text-[var(--dim)]">
          Tiket ini sudah ditutup. Buat tiket baru bila masih perlu bantuan.
        </p>
      ) : (
        <form onSubmit={submitReply} className="mt-6">
          <label htmlFor={`ticket-reply-${ticket.id}`} className="mb-1.5 block text-sm font-bold">
            Balasan
          </label>
          <textarea
            id={`ticket-reply-${ticket.id}`}
            aria-label="Balasan"
            className="input min-h-[110px] resize-y"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder={
              adminView ? "Tulis balasan untuk pengguna…" : "Tulis balasan untuk dukungan…"
            }
            {...FIELDS.replyTicket.body}
          />
          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn-primary mt-3 !px-6 !py-3">
            <Send size={16} /> {busy ? "Mengirim…" : "Kirim Balasan"}
          </button>
        </form>
      )}
    </section>
  );
}

function SupportPage({ ctx, initialSubject = "" }: { ctx: Ctx; initialSubject?: string }) {
  const [name, setName] = useState(ctx.user?.name ?? "");
  const [email, setEmail] = useState(ctx.user?.email ?? "");
  const [category, setCategory] = useState<TicketCategory>(
    initialSubject === "Permintaan reset kata sandi" ? "akun" : "lainnya",
  );
  const [subject, setSubject] = useState(initialSubject);
  const [messageSeed] = useState(initialSubject === "Permintaan reset kata sandi");
  const [message, setMessage] = useState(
    messageSeed
      ? "Halo admin, saya lupa kata sandi akun SocialBoost saya. Email akun saya sama dengan email pada formulir ini. Mohon bantu reset kata sandi setelah verifikasi kepemilikan akun."
      : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(!ctx.user || Boolean(initialSubject));
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectNewestTicket, setSelectNewestTicket] = useState(false);

  const selectedTicket =
    ctx.state.tickets.find((ticket) => ticket.id === selectedTicketId) ?? null;
  const visibleTickets = ctx.state.tickets.filter(
    (ticket) => statusFilter === "all" || ticket.status === statusFilter,
  );

  useEffect(() => {
    if (!selectNewestTicket) return;
    const newest = ctx.state.tickets[0];
    if (newest) {
      setSelectedTicketId(newest.id);
      setShowCreate(false);
      setSelectNewestTicket(false);
    }
  }, [ctx.state.tickets, selectNewestTicket]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const senderName = ctx.user?.name ?? name.trim();
    const senderEmail = ctx.user?.email ?? email.trim();
    if (senderName.length < 2) return setError("Nama wajib diisi.");
    if (!/^\S+@\S+\.\S+$/.test(senderEmail)) return setError("Format email tidak valid.");
    if (subject.trim().length < 3) return setError("Judul tiket wajib diisi.");
    if (message.trim().length < 10) return setError("Pesan minimal 10 karakter.");
    setBusy(true);
    const result = await ctx.run(() =>
      api.createTicket({
        token: ctx.token,
        name: senderName,
        email: senderEmail,
        category,
        subject: subject.trim(),
        message: message.trim(),
      }),
    );
    setBusy(false);
    if (result.success) {
      setSubject("");
      setMessage("");
      setCategory("lainnya");
      if (ctx.user) setSelectNewestTicket(true);
    } else {
      setError(result.message);
    }
  }

  const createForm = (
    <form onSubmit={submit} className="card mt-6 p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-extrabold">
          {ctx.user ? "Buat tiket baru" : "Kirim pesan dukungan"}
        </h2>
        {ctx.user && (
          <button
            type="button"
            className="btn-ghost !px-3.5 !py-2 text-sm"
            onClick={() => setShowCreate(false)}
          >
            Batal
          </button>
        )}
      </div>
      {!ctx.user && (
        <div className="mt-5 flex flex-col gap-4">
          <div>
            <label htmlFor="support-name" className="mb-1.5 block text-sm font-bold">Nama</label>
            <input id="support-name" aria-label="Nama" className="input" value={name} onChange={(e) => setName(e.target.value)} {...FIELDS.createTicket.name} />
          </div>
          <div>
            <label htmlFor="support-email" className="mb-1.5 block text-sm font-bold">Email</label>
            <input id="support-email" aria-label="Email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} {...FIELDS.createTicket.email} />
          </div>
        </div>
      )}
      <label htmlFor="support-category" className="mb-1.5 mt-4 block text-sm font-bold">Kategori</label>
      <select
        id="support-category"
        aria-label="Kategori"
        className="input"
        value={category}
        onChange={(e) => setCategory(e.target.value as TicketCategory)}
        {...FIELDS.createTicket.category}
      >
        {TICKET_CATEGORIES.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
      <label htmlFor="support-subject" className="mb-1.5 mt-4 block text-sm font-bold">Judul tiket</label>
      <input
        id="support-subject"
        aria-label="Judul tiket"
        className="input"
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        placeholder="Contoh: Penarikan belum masuk"
        {...FIELDS.createTicket.subject}
      />
      <label htmlFor="support-message" className="mb-1.5 mt-4 block text-sm font-bold">Pesan</label>
      <textarea
        id="support-message"
        aria-label="Pesan"
        className="input min-h-[130px] resize-y"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Ceritakan kendalamu sedetail mungkin…"
        {...FIELDS.createTicket.message}
      />
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="btn-primary mt-5 !px-6 !py-3">
        {busy ? "Mengirim…" : ctx.user ? "Buat Tiket" : "Kirim Pesan"}
      </button>
    </form>
  );

  return (
    <div className="fade-up mx-auto max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Dukungan</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--dim)]">
            {ctx.user
              ? "Percakapan Anda dengan dukungan. Buat tiket, lihat statusnya, dan balas langsung di percakapan tiket."
              : "Ada kendala tugas, saldo, atau penarikan? Kirim pesan lewat formulir ini, atau masuk untuk membuat tiket dan bercakap langsung dengan dukungan."}
          </p>
        </div>
        {ctx.user && !showCreate && !selectedTicket && (
          <button
            type="button"
            className="btn-primary shrink-0 !px-5 !py-3"
            onClick={() => setShowCreate(true)}
          >
            <Plus size={17} /> Buat tiket
          </button>
        )}
      </div>

      <SupportHelpLinks ctx={ctx} />

      {(ctx.state.settings.supportEmail || ctx.state.settings.supportTelegramUrl) && (
        <section className="card mt-6 flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6" aria-label="Kontak dukungan resmi">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-extrabold">Kontak dukungan resmi</h2>
            {ctx.state.settings.supportEmail && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--dim)]">
                <Mail size={16} className="text-[var(--accent)]" />
                Email support:
                <a
                  href={`mailto:${ctx.state.settings.supportEmail}`}
                  className="font-bold text-[var(--accent)] hover:underline"
                >
                  {ctx.state.settings.supportEmail}
                </a>
              </p>
            )}
            {ctx.state.settings.supportTelegramUrl && (
              <p className="mt-1 text-sm text-[var(--dim)]">
                Laporkan kendala atau buat dukungan langsung lewat Telegram resmi SocialBoost.
              </p>
            )}
          </div>
          <TelegramSupportButton url={ctx.state.settings.supportTelegramUrl} />
        </section>
      )}

      {!ctx.user && (
        <div className="card mt-6 flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="min-w-0">
            <p className="font-display font-bold">Lupa kata sandi?</p>
            <p className="text-sm text-[var(--dim)]">
              Reset kata sandi dilakukan manual lewat admin. Kirim permintaan dengan email akunmu,
              admin akan memverifikasi kepemilikan akun sebelum membantu reset.
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost shrink-0"
            onClick={() => {
              setCategory("akun");
              setSubject("Permintaan reset kata sandi");
              setMessage(
                "Halo admin, saya lupa kata sandi akun SocialBoost saya. Email akun saya sama dengan email pada formulir ini. Mohon bantu reset kata sandi setelah verifikasi kepemilikan akun.",
              );
              setShowCreate(true);
            }}
          >
            Minta Reset Kata Sandi
          </button>
        </div>
      )}

      {ctx.user && selectedTicket && !showCreate ? (
        <div className="mt-6">
          <TicketConversation
            key={selectedTicket.id}
            ctx={ctx}
            ticket={selectedTicket}
            onBack={() => setSelectedTicketId(null)}
          />
        </div>
      ) : (
        <>
          {showCreate && createForm}
          {ctx.user && (
            <section className="card mt-6 p-5 sm:p-6" aria-label="Daftar tiket dukungan saya">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-xl font-extrabold">
                  Percakapan <span className="text-[var(--dim)]">{ctx.state.tickets.length}</span>
                </h2>
                {!showCreate && (
                  <button
                    type="button"
                    className="btn-primary !px-4 !py-2 text-sm"
                    onClick={() => setShowCreate(true)}
                  >
                    <Plus size={16} /> Buat tiket
                  </button>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2" aria-label="Filter status tiket">
                {[
                  { id: "all", label: "Semua" },
                  { id: "open", label: "Terbuka" },
                  { id: "answered", label: "Dijawab" },
                  { id: "closed", label: "Ditutup" },
                ].map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    aria-pressed={statusFilter === filter.id}
                    onClick={() => setStatusFilter(filter.id)}
                    className={`chip ${statusFilter === filter.id ? "chip-active" : ""}`}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
              {visibleTickets.length ? (
                <ul className="mt-5 flex flex-col gap-3">
                  {visibleTickets.map((ticket) => {
                    const lastMessage = ticket.messages[ticket.messages.length - 1];
                    return (
                      <li key={ticket.id}>
                        <button
                          type="button"
                          aria-label={`Buka tiket ${ticket.subject}`}
                          onClick={() => {
                            setSelectedTicketId(ticket.id);
                            setShowCreate(false);
                          }}
                          className="flex w-full items-start gap-3 rounded-2xl border border-[var(--border)] p-4 text-left transition hover:border-[var(--accent)] hover:bg-[var(--soft)]"
                        >
                          <span className="grad flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                            <MessageCircle size={20} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-display font-bold">{ticket.subject}</span>
                            <span className="mt-0.5 line-clamp-2 block text-sm text-[var(--dim)]">
                              {lastMessage?.senderRole === "admin" ? "Dukungan: " : ""}
                              {lastMessage?.body ?? ticket.message}
                            </span>
                            <span className="mt-1 block text-xs text-[var(--dim)]">
                              {ticketCategoryLabel(ticket.category)} · {fmtDateTime(ticket.updatedAt)}
                            </span>
                          </span>
                          <StatusBadge status={ticket.status} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-5">
                  <EmptyState
                    icon={<MessageCircle size={24} />}
                    title={ctx.state.tickets.length ? "Tidak ada tiket pada status ini" : "Belum ada tiket dukungan"}
                    body={
                      ctx.state.tickets.length
                        ? "Pilih filter status lain untuk melihat tiketmu."
                        : "Buat tiket pertama bila ada kendala tugas, saldo, penarikan, atau pesanan."
                    }
                    action={
                      !showCreate ? (
                        <button type="button" onClick={() => setShowCreate(true)} className="btn-primary mt-3">
                          <Plus size={16} /> Buat tiket
                        </button>
                      ) : undefined
                    }
                  />
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function CampaignStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    active: { label: "Aktif", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    completed: { label: "Selesai", cls: "bg-violet-500/15 text-violet-600 dark:text-violet-400" },
    cancelled: { label: "Dibatalkan", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
  };
  const item = map[status] ?? { label: status, cls: "bg-zinc-500/15 text-zinc-500" };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${item.cls}`}>
      {item.label}
    </span>
  );
}

const ORDER_STATUS_META: Record<string, { label: string; cls: string }> = {
  awaiting_payment: {
    label: "Menunggu Pembayaran",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  },
  awaiting_verification: {
    label: "Menunggu Verifikasi",
    cls: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  },
  payment_success: {
    label: "Pembayaran Berhasil",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  },
  processing: {
    label: "Sedang Diproses",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  },
  completed: { label: "Selesai", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  failed: { label: "Gagal", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
  refunded: { label: "Refund", cls: "bg-zinc-500/15 text-zinc-500 dark:text-zinc-400" },
};

function OrderStatusBadge({ status }: { status: string }) {
  const item = ORDER_STATUS_META[status] ?? {
    label: status,
    cls: "bg-zinc-500/15 text-zinc-500",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${item.cls}`}>
      {item.label}
    </span>
  );
}

function paymentMethodLabel(method: string | null): string {
  if (!method) return "-";
  if (method === "balance") return "Saldo pengiklan";
  if (method === "bank") return "Transfer bank";
  if (method === "gopay") return "GoPay";
  if (method === "qris") return "QRIS";
  return method.toUpperCase();
}

type PaymentMethodInfo = State["paymentMethods"][number];
type TransferMethod = "dana" | "gopay" | "ovo" | "bank" | "qris";

const TRANSFER_METHODS: Array<{ id: TransferMethod; label: string; numberLabel: string }> = [
  { id: "dana", label: "DANA", numberLabel: "Nomor DANA" },
  { id: "gopay", label: "GoPay", numberLabel: "Nomor GoPay" },
  { id: "ovo", label: "OVO", numberLabel: "Nomor OVO" },
  { id: "bank", label: "Transfer bank", numberLabel: "Nomor rekening" },
  { id: "qris", label: "QRIS", numberLabel: "QRIS" },
];

function usablePaymentMethods(state: State): PaymentMethodInfo[] {
  return state.paymentMethods.filter(
    (m) =>
      m.active &&
      m.accountName.trim() &&
      // QRIS is paid by scanning the QR image, so it has no account number.
      (m.method === "qris" ||
        (m.accountNumber.trim() && (m.method !== "bank" || m.bankName.trim()))),
  );
}

// An order awaiting payment only accepts proof when the buyer can actually
// see where to pay: either the destination snapshotted at checkout is
// complete, or the order's method is currently configured (active with
// owner name + number, or the bundled QRIS image). Unconfigured
// DANA/GoPay/OVO/Bank methods are hidden by usablePaymentMethods above and
// must never accept proof just because a warning is shown.
function orderHasPaymentDestination(order: Order, methods: PaymentMethodInfo[]): boolean {
  const snapshotComplete =
    order.paymentAccountName.trim().length > 0 &&
    (order.paymentMethod === "qris"
      ? Boolean(order.paymentQrImage)
      : order.paymentAccountNumber.trim().length > 0 &&
        (order.paymentMethod !== "bank" || order.paymentBankName.trim().length > 0));
  if (snapshotComplete) return true;
  const method =
    order.paymentMethod && order.paymentMethod !== "balance" ? order.paymentMethod : null;
  return method
    ? methods.some((m) => m.method === method)
    : methods.length > 0;
}

// qrImage "default" (or empty) = bundled QRIS image; a data URL = the
// replacement image admin uploaded.
function qrisImageSrc(qrImage: string): string {
  return qrImage.startsWith("data:image/") ? qrImage : qrisDefaultImage;
}

// Reads an admin-uploaded QRIS image and shrinks it (max 1200px, then
// smaller/lossier only if still too big) so it fits the server size cap
// while staying sharp enough to scan.
async function qrImageFileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas tidak tersedia");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      const png = canvas.toDataURL("image/png");
      if (png.length <= 1_200_000) return png;
      const jpeg = canvas.toDataURL("image/jpeg", 0.92);
      if (jpeg.length <= 1_200_000) return jpeg;
      scale *= 0.75;
    }
    throw new Error("gambar terlalu besar");
  } finally {
    bitmap.close();
  }
}

// Detail tujuan pembayaran admin yang tampil otomatis sesuai metode yang
// dipilih pembeli (atau snapshot tersimpan pada pesanan). Pembeli tidak
// mengetik nomor tujuan; nomor selalu dari pengaturan admin. Untuk QRIS,
// kode QR dibuat ulang di browser dengan nominal persis total belanja
// (lihat ./qris) supaya aplikasi pembayaran pembeli langsung mengisi
// jumlahnya — pembeli tidak mengetik nominal, jadi tidak ada lagi risiko
// kelebihan/kekurangan bayar. Payload QRIS admin tersimpan di kolom
// accountNumber metode QRIS; kosong berarti payload bawaan ULTRAMANSHOP
// (selama gambar QRIS-nya juga bawaan). Payload tidak valid / gambar
// pengganti tanpa payload -> gambar QRIS statis + instruksi manual.
function PaymentDestination({
  method,
  accountName,
  accountNumber,
  bankName,
  qrImage = "",
  amount,
  amountLabel = "Total yang harus ditransfer",
}: {
  method: string;
  accountName: string;
  accountNumber: string;
  bankName: string;
  qrImage?: string;
  amount: number;
  amountLabel?: string;
}) {
  const [copied, setCopied] = useState<"number" | "amount" | null>(null);
  const label = paymentMethodLabel(method);
  const numberLabel =
    TRANSFER_METHODS.find((m) => m.id === method)?.numberLabel ?? "Nomor tujuan";
  async function copyText(kind: "number" | "amount", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  }
  const amountRow = (displayLabel: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
      <dt className="text-[var(--dim)]">{displayLabel}</dt>
      <dd className="flex items-center gap-2">
        <span className="font-display text-2xl font-extrabold text-[var(--accent)]">
          {fmtRp(amount)}
        </span>
        {amount > 0 && (
          <button
            type="button"
            onClick={() => void copyText("amount", String(amount))}
            aria-label={`Salin nominal ${fmtRp(amount)}`}
            className="btn-ghost !px-3 !py-1.5 text-xs"
          >
            {copied === "amount" ? <Check size={13} /> : <Copy size={13} />}
            {copied === "amount" ? "Tersalin" : "Salin nominal"}
          </button>
        )}
      </dd>
    </div>
  );
  if (method === "qris") {
    const customImage = qrImage.startsWith("data:image/");
    const payload = accountNumber.trim()
      ? accountNumber.trim()
      : customImage
        ? ""
        : DEFAULT_QRIS_PAYLOAD;
    const dynamicQr = payload && amount > 0 ? dynamicQrisQr(payload, amount) : null;
    return (
      <div
        className="rounded-2xl border border-[var(--accent)] bg-[var(--soft)] p-4"
        aria-live="polite"
      >
        <p className="font-display text-sm font-extrabold">Bayar pakai QRIS</p>
        {dynamicQr ? (
          <svg
            viewBox={`0 0 ${dynamicQr.size} ${dynamicQr.size}`}
            role="img"
            aria-label={`Kode QRIS a.n. ${accountName} sebesar ${fmtRp(amount)}, nominal terisi otomatis`}
            className="mx-auto mt-3 w-full max-w-[320px] rounded-2xl bg-white"
            shapeRendering="crispEdges"
          >
            <rect width={dynamicQr.size} height={dynamicQr.size} fill="#ffffff" />
            <path d={dynamicQr.path} fill="#000000" />
          </svg>
        ) : (
          <img
            src={qrisImageSrc(qrImage)}
            alt={`Kode QRIS a.n. ${accountName}`}
            className="mx-auto mt-3 w-full max-w-[320px] rounded-2xl bg-white"
          />
        )}
        <dl className="mt-3 flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-[var(--dim)]">Nama pemilik QRIS</dt>
            <dd className="font-bold">{accountName}</dd>
          </div>
          {amountRow(
            amountLabel === "Total yang harus ditransfer"
              ? "Total yang harus dibayar"
              : amountLabel,
          )}
        </dl>
        {dynamicQr ? (
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            Scan kode QRIS di atas pakai aplikasi pembayaran berlogo QRIS —{" "}
            <strong className="text-[var(--text)]">
              nominal {fmtRp(amount)} sudah terisi otomatis
            </strong>
            , kamu tidak perlu mengetik jumlahnya. Periksa nama pemilik dan nominal yang
            muncul sama persis dengan di atas, jangan ubah nominalnya, lalu bayar dan unggah foto bukti pembayarannya.
          </p>
        ) : amount > 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            Scan kode QRIS di atas pakai aplikasi pembayaran berlogo QRIS, lalu ketik nominal{" "}
            <strong className="text-[var(--text)]">{fmtRp(amount)}</strong> persis seperti di
            atas — jangan lebih, jangan kurang. Pastikan nama pemilik yang muncul sama dengan
            nama di atas, lalu unggah foto bukti pembayarannya.
          </p>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            Isi nominal di atas dulu — kode QRIS akan dibuat dengan nominal yang terisi
            otomatis, jadi kamu tinggal scan dan bayar.
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      className="rounded-2xl border border-[var(--accent)] bg-[var(--soft)] p-4"
      aria-live="polite"
    >
      <p className="font-display text-sm font-extrabold">
        Transfer ke {label}
        {method === "bank" && bankName ? ` · ${bankName}` : ""}
      </p>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        {method === "bank" && bankName && (
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-[var(--dim)]">Nama bank</dt>
            <dd className="font-bold">{bankName}</dd>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <dt className="text-[var(--dim)]">{numberLabel}</dt>
          <dd className="flex items-center gap-2">
            <strong className="font-display text-base tracking-wide">{accountNumber}</strong>
            <button
              type="button"
              onClick={() => void copyText("number", accountNumber)}
              aria-label={`Salin ${numberLabel.toLowerCase()} ${label}`}
              className="btn-ghost !px-3 !py-1.5 text-xs"
            >
              {copied === "number" ? <Check size={13} /> : <Copy size={13} />}
              {copied === "number" ? "Tersalin" : "Salin nomor"}
            </button>
          </dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-[var(--dim)]">Nama pemilik akun</dt>
          <dd className="font-bold">{accountName}</dd>
        </div>
        {amountRow(amountLabel)}
      </dl>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        Transfer{" "}
        <strong className="text-[var(--text)]">persis {fmtRp(amount)}</strong> — jangan lebih,
        jangan kurang. Pakai tombol <strong className="text-[var(--text)]">Salin nominal</strong>{" "}
        lalu tempel di aplikasi pembayaranmu supaya tidak salah ketik, dan pastikan nama pemilik
        yang muncul sama dengan nama di atas sebelum transfer.
      </p>
    </div>
  );
}
type Order = State["orders"][number];

function OrderHistoryList({ order }: { order: Order }) {
  if (!order.history.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-[var(--dim)] hover:text-[var(--accent)]">
        Riwayat status
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5 border-l-2 border-[var(--border)] pl-4">
        {order.history.map((h, i) => (
          <li key={i} className="text-xs text-[var(--dim)]">
            <strong className="text-[var(--text)]">
              {ORDER_STATUS_META[h.toStatus]?.label ?? h.toStatus}
            </strong>{" "}
            · {fmtDateTime(h.createdAt)}
            {h.note ? <span className="block">{h.note}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function CampaignsPage({ ctx }: { ctx: Ctx }) {
  const user = ctx.user as AppUser;
  const services = ctx.state.services;
  const [showCreate, setShowCreate] = useState(false);
  const [showTopup, setShowTopup] = useState(false);
  const [platform, setPlatform] = useState("instagram");
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [targetUrl, setTargetUrl] = useState("");
  const [quantity, setQuantity] = useState("100");
  const paymentMethods = usablePaymentMethods(ctx.state);
  // No payment method is preselected. The QRIS image and every transfer
  // destination detail (owner name, number, bank name) must stay hidden
  // until the buyer explicitly chooses a payment method; before that,
  // only the list of payment options is shown.
  const [paymentChoice, setPaymentChoice] = useState<TransferMethod | "balance" | null>(null);
  const [busy, setBusy] = useState(false);
  const [topupAmount, setTopupAmount] = useState("");
  const [topupMethod, setTopupMethod] = useState<TransferMethod | null>(null);
  const [topupProof, setTopupProof] = useState("");
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);
  const [proofDrafts, setProofDrafts] = useState<
    Record<number, { method: TransferMethod | null; proof: string }>
  >({});

  const platformServices = services.filter((s) => s.platform === platform);
  const service = platformServices.find((s) => s.id === serviceId) ?? platformServices[0];
  const quantityNum = Math.max(0, Number(quantity.replace(/[^0-9]/g, "")) || 0);
  const totalPrice = service ? Math.ceil((service.pricePer1000 * quantityNum) / 1000) : 0;
  const balanceAfter = user.advertiserBalance - totalPrice;
  const instructions = ctx.state.settings.topupInstructions;

  async function checkout(e: FormEvent) {
    e.preventDefault();
    if (!service) return ctx.toast("Pilih layanan dulu.", "error");
    if (!/^https:\/\//i.test(targetUrl.trim())) {
      return ctx.toast("Link target wajib diisi dan harus diawali https://", "error");
    }
    if (quantityNum < service.minQuantity || quantityNum > service.maxQuantity) {
      return ctx.toast(
        `Jumlah untuk ${service.name} harus antara ${service.minQuantity.toLocaleString("id-ID")} dan ${service.maxQuantity.toLocaleString("id-ID")}.`,
        "error",
      );
    }
    if (!paymentChoice) {
      return ctx.toast("Pilih metode pembayaran dulu.", "error");
    }
    if (paymentChoice === "balance" && totalPrice > user.advertiserBalance) {
      return ctx.toast(
        "Saldo pengiklan tidak cukup. Pilih metode transfer atau isi saldo dulu.",
        "error",
      );
    }
    if (
      paymentChoice !== "balance" &&
      !paymentMethods.some((m) => m.method === paymentChoice)
    ) {
      return ctx.toast(
        "Metode pembayaran itu belum aktif. Pilih metode pembayaran lain.",
        "error",
      );
    }
    setBusy(true);
    const result = await ctx.run(() =>
      api.createOrder({
        token: ctx.token,
        serviceId: service.id,
        targetUrl: targetUrl.trim(),
        quantity: quantityNum,
        paymentChoice,
      }),
    );
    setBusy(false);
    if (result.success) {
      setTargetUrl("");
      setPaymentChoice(null);
      setShowCreate(false);
    }
  }

  async function submitProof(order: Order) {
    const fixedMethod =
      order.paymentMethod && order.paymentMethod !== "balance"
        ? (order.paymentMethod as TransferMethod)
        : null;
    const draft = proofDrafts[order.id] ?? {
      method: fixedMethod,
      proof: "",
    };
    const method = fixedMethod ?? draft.method;
    if (!method) {
      return ctx.toast("Pilih metode pembayaran dulu.", "error");
    }
    if (!orderHasPaymentDestination(order, paymentMethods)) {
      return ctx.toast(
        "Tujuan pembayaran pesanan ini belum diatur admin, jadi bukti pembayaran belum bisa dikirim. Hubungi admin lewat halaman Dukungan.",
        "error",
      );
    }
    if (!draft.proof.startsWith("data:image/")) {
      return ctx.toast(
        "Unggah foto/screenshot bukti pembayaran dulu sebelum mengirim.",
        "error",
      );
    }
    setBusy(true);
    const result = await ctx.run(() =>
      api.submitOrderPayment({
        token: ctx.token,
        orderId: order.id,
        method,
        proof: draft.proof.trim(),
      }),
    );
    setBusy(false);
    if (result.success) {
      setProofDrafts((d) => ({ ...d, [order.id]: { method, proof: "" } }));
    }
  }

  async function requestTopup(e: FormEvent) {
    e.preventDefault();
    const amount = Number(topupAmount.replace(/[^0-9]/g, "")) || 0;
    if (amount < 10000) return ctx.toast("Isi saldo minimal Rp10.000.", "error");
    if (!topupMethod) {
      return ctx.toast("Pilih metode pembayaran dulu.", "error");
    }
    if (!paymentMethods.some((m) => m.method === topupMethod)) {
      return ctx.toast(
        "Metode pembayaran itu belum aktif. Pilih metode pembayaran lain.",
        "error",
      );
    }
    if (!topupProof.startsWith("data:image/")) {
      return ctx.toast(
        "Unggah foto/screenshot bukti transfer dulu sebelum mengajukan isi saldo.",
        "error",
      );
    }
    setBusy(true);
    const result = await ctx.run(() =>
      api.requestTopup({
        token: ctx.token,
        amount,
        method: topupMethod,
        proof: topupProof.trim(),
      }),
    );
    setBusy(false);
    if (result.success) {
      setTopupAmount("");
      setTopupProof("");
      setTopupMethod(null);
      setShowTopup(false);
    }
  }

  return (
    <div className="fade-up">
      <div className="flex items-center gap-3">
        <span className="grad flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
          <Megaphone size={21} />
        </span>
        <div>
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Kampanye</h1>
          <p className="text-sm text-[var(--dim)]">
            Sisi Pengiklan: pesan layanan Instagram, TikTok, YouTube, dan Telegram. Pembayaran
            manual diverifikasi admin, lalu pesanan diproses.
          </p>
        </div>
      </div>

      <section className="grad mt-6 rounded-[28px] p-6 text-white sm:p-8" aria-label="Saldo pengiklan">
        <p className="text-sm font-semibold text-white/85">Saldo pengiklan</p>
        <p className="mt-1 font-display text-4xl font-extrabold">{fmtRp(user.advertiserBalance)}</p>
        <p className="mt-1 text-sm text-white/85">
          Terpisah dari saldo pekerja ({fmtRp(user.balance)}). Bisa dipakai membayar pesanan;
          refund ke saldo juga masuk ke sini.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              if (!showCreate) setPaymentChoice(null);
              setShowCreate((v) => !v);
              setShowTopup(false);
            }}
            aria-expanded={showCreate}
            className="inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-3 font-display text-sm font-extrabold text-[#c2187a] shadow-xl transition hover:-translate-y-0.5"
          >
            <Plus size={17} /> Pesan Layanan
          </button>
          <button
            type="button"
            onClick={() => {
              if (!showTopup) setTopupMethod(null);
              setShowTopup((v) => !v);
              setShowCreate(false);
            }}
            aria-expanded={showTopup}
            className="inline-flex items-center gap-2 rounded-2xl border border-white/50 px-5 py-3 font-display text-sm font-extrabold text-white transition hover:bg-white/10"
          >
            <Wallet size={17} /> Isi saldo
          </button>
        </div>
      </section>

      {showCreate && (
        <form onSubmit={checkout} className="card mt-6 p-6">
          <SectionTitle title="Pesan layanan" />
          <p className="mb-5 rounded-xl bg-amber-500/10 px-4 py-3 text-sm font-semibold leading-relaxed text-amber-700 dark:text-amber-400">
            Pemenuhan dilakukan manual oleh admin/pekerja, bukan otomatis. Jumlah
            pesanan dibatasi maksimal 10.000 per pesanan, dan pesanan besar
            membutuhkan waktu lebih lama sampai selesai.
          </p>
          <fieldset>
            <legend className="mb-2 text-sm font-bold">1. Pilih platform</legend>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={platform === p.id}
                  onClick={() => {
                    setPlatform(p.id);
                    setServiceId(null);
                  }}
                  className={`chip ${platform === p.id ? "chip-active" : ""}`}
                >
                  <PlatformIcon platform={p.id} size={16} /> {p.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-5">
            <legend className="mb-2 text-sm font-bold">2. Pilih jenis layanan</legend>
            {platformServices.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {platformServices.map((s) => {
                  const meta = platformMeta(s.platform);
                  const selected = service?.id === s.id;
                  return (
                    <label
                      key={s.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--soft)]"
                          : "border-[var(--border)] hover:border-[var(--accent)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="order-service"
                        value={s.id}
                        checked={selected}
                        onChange={() => setServiceId(s.id)}
                        className="mt-1 h-4 w-4 shrink-0 accent-[#f72585]"
                        aria-label={`Layanan ${s.name}`}
                      />
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                        style={{ background: meta.soft, color: meta.color }}
                      >
                        <PlatformIcon platform={s.platform} size={20} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold">{s.name}</span>
                        {s.description && (
                          <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                            {s.description}
                          </span>
                        )}
                        <span className="mt-1 block text-xs font-semibold text-[var(--dim)]">
                          {fmtRp(s.pricePer1000)} / 1.000 · jumlah {s.minQuantity.toLocaleString("id-ID")}–
                          {s.maxQuantity.toLocaleString("id-ID")}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-xl bg-[var(--soft)] px-4 py-3 text-sm text-[var(--dim)]">
                Belum ada layanan {platformMeta(platform).label} yang tersedia. Pilih platform
                lain atau hubungi admin lewat Support.
              </p>
            )}
          </fieldset>

          {service && (
            <>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="order-target" className="mb-1.5 block text-sm font-bold">
                    3. Link target (wajib)
                  </label>
                  <input
                    id="order-target"
                    aria-label="Link target pesanan"
                    className="input"
                    value={targetUrl}
                    onChange={(e) => setTargetUrl(e.target.value)}
                    placeholder={service.targetHint || "https://…"}
                    inputMode="url"
                    {...FIELDS.createOrder.targetUrl}
                  />
                  <p className="mt-1.5 text-xs text-[var(--dim)]">
                    Profil untuk pengikut, postingan/video untuk suka, channel untuk subscribe,
                    grup/channel untuk anggota Telegram. Pastikan akun tidak diprivat.
                  </p>
                </div>
                <div>
                  <label htmlFor="order-quantity" className="mb-1.5 block text-sm font-bold">
                    4. Jumlah pembelian
                  </label>
                  <input
                    id="order-quantity"
                    aria-label="Jumlah pembelian"
                    {...FIELDS.createOrder.quantity}
                    type="text"
                    inputMode="numeric"
                    className="input"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[50, 100, 500, 1000, 5000].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className="chip !px-3 !py-1 text-xs"
                        aria-label={`Jumlah ${n.toLocaleString("id-ID")}`}
                        onClick={() => setQuantity(String(n))}
                      >
                        {n.toLocaleString("id-ID")}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--dim)]">
                    Minimal {service.minQuantity.toLocaleString("id-ID")}, maksimal{" "}
                    {service.maxQuantity.toLocaleString("id-ID")}.
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--soft)] p-4 text-sm" aria-live="polite">
                  <p className="flex justify-between gap-3">
                    <span className="text-[var(--dim)]">Layanan</span>
                    <strong className="text-right">{service.name}</strong>
                  </p>
                  <p className="mt-1 flex justify-between gap-3">
                    <span className="text-[var(--dim)]">Harga per 1.000</span>
                    <strong>{fmtRp(service.pricePer1000)}</strong>
                  </p>
                  <p className="mt-1 flex justify-between gap-3">
                    <span className="text-[var(--dim)]">Jumlah</span>
                    <strong>{quantityNum.toLocaleString("id-ID")}</strong>
                  </p>
                  <p className="mt-1 flex justify-between gap-3">
                    <span className="text-[var(--dim)]">Total harga</span>
                    <strong className="font-display text-base text-[var(--accent)]">
                      {fmtRp(totalPrice)}
                    </strong>
                  </p>
                </div>
              </div>

              <fieldset className="mt-5">
                <legend className="mb-2 text-sm font-bold">5. Metode pembayaran</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {paymentMethods.map((m) => (
                    <label
                      key={m.method}
                      className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                        paymentChoice === m.method
                          ? "border-[var(--accent)] bg-[var(--soft)]"
                          : "border-[var(--border)] hover:border-[var(--accent)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="order-payment"
                        value={m.method}
                        checked={paymentChoice === m.method}
                        onChange={() => setPaymentChoice(m.method as TransferMethod)}
                        className="mt-1 h-4 w-4 shrink-0 accent-[#f72585]"
                        aria-label={`Bayar via ${m.label}`}
                      />
                      <span>
                        <span className="block text-sm font-bold">{m.label}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                          {m.method === "qris"
                            ? "Kode QRIS nominal otomatis, nama pemilik, dan total pembayaran tampil setelah metode ini dipilih — tinggal scan, nominalnya sudah terisi."
                            : "Detail tujuan transfer tampil setelah metode ini dipilih."}
                        </span>
                      </span>
                    </label>
                  ))}
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                      paymentChoice === "balance"
                        ? "border-[var(--accent)] bg-[var(--soft)]"
                        : "border-[var(--border)] hover:border-[var(--accent)]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="order-payment"
                      value="balance"
                      checked={paymentChoice === "balance"}
                      onChange={() => setPaymentChoice("balance")}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#f72585]"
                      aria-label="Bayar dari saldo pengiklan"
                    />
                    <span>
                      <span className="block text-sm font-bold">Saldo pengiklan</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                        Saldo kamu {fmtRp(user.advertiserBalance)}
                        {paymentChoice === "balance"
                          ? balanceAfter < 0
                            ? `, kurang ${fmtRp(balanceAfter)} untuk pesanan ini.`
                            : `, tersisa ${fmtRp(balanceAfter)} setelah checkout.`
                          : ". Langsung Pembayaran Berhasil karena saldo sudah terverifikasi saat isi saldo."}
                      </span>
                    </span>
                  </label>
                </div>
                {paymentMethods.length === 0 && (
                  <p className="mt-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-700 dark:text-amber-400">
                    Admin belum mengaktifkan metode pembayaran (DANA, GoPay, OVO, Bank, atau
                    QRIS). Untuk saat ini pesanan hanya bisa dibayar dari saldo pengiklan.
                  </p>
                )}
                {!paymentChoice && (
                  <p className="mt-3 text-sm text-[var(--dim)]">
                    Pilih salah satu metode pembayaran di atas untuk melihat detail tujuan
                    pembayarannya.
                  </p>
                )}
                {(() => {
                  const selected = paymentMethods.find((m) => m.method === paymentChoice);
                  if (!selected) return null;
                  return (
                    <div className="mt-4 flex flex-col gap-3">
                      <PaymentDestination
                        method={selected.method}
                        accountName={selected.accountName}
                        accountNumber={selected.accountNumber}
                        bankName={selected.bankName}
                        qrImage={selected.qrImage}
                        amount={totalPrice}
                      />
                      {instructions && (
                        <p className="whitespace-pre-line rounded-xl bg-[var(--soft)] px-4 py-3 text-sm leading-relaxed">
                          {instructions}
                        </p>
                      )}
                      <p className="text-sm text-[var(--dim)]">
                        Setelah checkout,{" "}
                        {selected.method === "qris"
                          ? `scan QRIS di atas — nominal ${fmtRp(totalPrice)} sudah terisi otomatis, tinggal bayar`
                          : `transfer persis ${fmtRp(totalPrice)} ke tujuan di atas`}{" "}
                        lalu unggah foto bukti pembayaran pada pesananmu. Admin memverifikasi pembayaran
                        sebelum pesanan diproses.
                      </p>
                    </div>
                  );
                })()}
              </fieldset>

              {paymentChoice === "balance" && totalPrice > user.advertiserBalance && (
                <p
                  role="alert"
                  className="mt-4 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400"
                >
                  Saldo pengiklan tidak cukup untuk total {fmtRp(totalPrice)}. Pilih metode
                  transfer atau isi saldo dulu.
                </p>
              )}
              <p className="mt-4 text-sm text-[var(--dim)]">
                Alur pesanan: Menunggu Pembayaran → Menunggu Verifikasi → Pembayaran Berhasil →
                Sedang Diproses → Selesai. Pesanan baru diproses setelah pembayaran terverifikasi
                admin.
              </p>
              <button
                type="submit"
                disabled={
                  busy ||
                  !paymentChoice ||
                  (paymentChoice === "balance"
                    ? totalPrice > user.advertiserBalance
                    : !paymentMethods.some((m) => m.method === paymentChoice))
                }
                className="btn-primary mt-5"
              >
                <ReceiptText size={17} /> {busy ? "Memproses…" : `Checkout · ${fmtRp(totalPrice)}`}
              </button>
            </>
          )}
        </form>
      )}

      {showTopup && (
        <form onSubmit={requestTopup} className="card mt-6 p-6">
          <SectionTitle title="Isi saldo pengiklan" />
          <div className="rounded-2xl bg-[var(--soft)] p-4 text-sm leading-relaxed">
            {paymentMethods.length === 0 ? (
              <p>
                Admin belum mengaktifkan metode pembayaran (DANA, GoPay, OVO, Bank, atau
                QRIS), jadi isi saldo belum bisa diajukan. Hubungi admin lewat halaman Dukungan.
              </p>
            ) : (
              <p>
                Pilih metode pembayaran di bawah — nomor tujuan atau kode QRIS admin tampil
                otomatis. Khusus QRIS nominalnya sudah terisi otomatis saat di-scan. Bayar
                persis sesuai nominal, lalu unggah foto bukti pembayarannya di sini.
              </p>
            )}
            <p className="mt-2 text-[var(--dim)]">
              Isi saldo masih manual (belum ada pembayaran otomatis). Saldo pengiklan bertambah
              hanya setelah admin menyetujui foto bukti transfermu.
            </p>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="topup-amount" className="mb-1.5 block text-sm font-bold">
                Nominal (Rp)
              </label>
              <input
                id="topup-amount"
                aria-label="Nominal isi saldo"
                {...FIELDS.requestTopup.amount}
                type="text"
                inputMode="numeric"
                className="input"
                value={topupAmount}
                onChange={(e) => setTopupAmount(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="Contoh: 50000"
              />
              <p className="mt-1.5 text-xs text-[var(--dim)]">Minimal Rp10.000.</p>
            </div>
            <div>
              <label htmlFor="topup-method" className="mb-1.5 block text-sm font-bold">
                Metode transfer
              </label>
              <select
                id="topup-method"
                aria-label="Metode transfer isi saldo"
                className="input"
                value={topupMethod ?? ""}
                onChange={(e) =>
                  setTopupMethod(
                    e.target.value ? (e.target.value as TransferMethod) : null,
                  )
                }
                disabled={paymentMethods.length === 0}
              >
                <option value="">Pilih metode pembayaran</option>
                {paymentMethods.map((m) => (
                  <option key={m.method} value={m.method}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            {(() => {
              const selected = paymentMethods.find((m) => m.method === topupMethod);
              if (!selected) return null;
              return (
                <div className="flex flex-col gap-3 sm:col-span-2">
                  <PaymentDestination
                    method={selected.method}
                    accountName={selected.accountName}
                    accountNumber={selected.accountNumber}
                    bankName={selected.bankName}
                    qrImage={selected.qrImage}
                    amount={Number(topupAmount.replace(/[^0-9]/g, "")) || 0}
                    amountLabel={
                      selected.method === "qris"
                        ? "Nominal yang harus dibayar"
                        : "Nominal yang harus ditransfer"
                    }
                  />
                  {instructions && (
                    <p className="whitespace-pre-line rounded-xl bg-[var(--soft)] px-4 py-3 text-sm leading-relaxed">
                      {instructions}
                    </p>
                  )}
                </div>
              );
            })()}
            <div className="sm:col-span-2">
              <PaymentProofUpload
                id="topup-proof"
                label="Foto bukti transfer"
                ariaLabel="Unggah foto bukti transfer isi saldo"
                value={topupProof}
                disabled={paymentMethods.length === 0}
                onChange={setTopupProof}
                onError={(message) => ctx.toast(message, "error")}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy || paymentMethods.length === 0 || !topupMethod || !topupProof}
            className="btn-primary mt-5"
          >
            <Wallet size={17} /> {busy ? "Mengirim…" : "Ajukan Isi Saldo"}
          </button>
        </form>
      )}

      {ctx.state.topups.length > 0 && (
        <section className="card mt-6 p-6">
          <SectionTitle title="Pengajuan isi saldo saya" />
          <ul className="flex flex-col gap-3">
            {ctx.state.topups.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] p-4">
                <div className="min-w-[200px] flex-1">
                  <p className="font-display font-bold">
                    {fmtRp(t.amount)} via {paymentMethodLabel(t.method)}
                  </p>
                  {(t.accountNumber || t.method === "qris") && (
                    <p className="text-xs text-[var(--dim)]">
                      Tujuan:{" "}
                      {t.method === "qris"
                        ? `QRIS a.n. ${t.accountName}`
                        : `${t.method === "bank" && t.bankName ? `${t.bankName} · ` : ""}${t.accountNumber} a.n. ${t.accountName}`}
                    </p>
                  )}
                  <p className="text-xs text-[var(--dim)]">
                    {fmtDateTime(t.createdAt)}
                  </p>
                  <PaymentProofView
                    proof={t.proof}
                    alt={`Foto bukti transfer isi saldo ${fmtRp(t.amount)}`}
                  />
                </div>
                <StatusBadge status={t.status} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <SectionTitle title="Pesanan saya" />
        {ctx.state.orders.length ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {ctx.state.orders.map((order) => {
              const meta = platformMeta(order.platform);
              const fixedMethod =
                order.paymentMethod && order.paymentMethod !== "balance"
                  ? (order.paymentMethod as TransferMethod)
                  : null;
              const draft = proofDrafts[order.id] ?? {
                method: fixedMethod,
                proof: "",
              };
              // Destination detail is shown only for the method the buyer
              // already chose at checkout (fixedMethod / its snapshot) or
              // after they pick a method here. Nothing is preselected, so
              // the QRIS image never appears before a choice is made.
              const draftDestination = draft.method
                ? paymentMethods.find((m) => m.method === draft.method)
                : undefined;
              const hasSnapshotDestination = Boolean(
                order.paymentAccountNumber ||
                  (order.paymentMethod === "qris" && order.paymentQrImage),
              );
              const hasPaymentDestination = orderHasPaymentDestination(
                order,
                paymentMethods,
              );
              const canSubmitProof =
                hasPaymentDestination &&
                (fixedMethod
                  ? true
                  : Boolean(
                      draft.method &&
                        paymentMethods.some((m) => m.method === draft.method),
                    ));
              return (
                <article key={order.id} className="card fade-up flex flex-col gap-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className="flex h-12 w-12 items-center justify-center rounded-2xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={order.platform} size={24} />
                    </span>
                    <OrderStatusBadge status={order.status} />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold">{order.serviceName}</h3>
                    <p className="text-xs font-semibold text-[var(--dim)]">
                      {order.orderCode} · {meta.label} · {fmtDateTime(order.createdAt)}
                    </p>
                    <a
                      href={order.targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 flex items-center gap-1 break-all text-sm font-semibold text-[var(--accent)] hover:underline"
                    >
                      {order.targetUrl} <ExternalLink size={13} className="shrink-0" />
                    </a>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Jumlah</dt>
                      <dd className="font-display font-extrabold">
                        {order.quantity.toLocaleString("id-ID")}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Total harga</dt>
                      <dd className="font-display font-extrabold">{fmtRp(order.totalPrice)}</dd>
                    </div>
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Harga / 1.000</dt>
                      <dd className="font-display font-extrabold">{fmtRp(order.pricePer1000)}</dd>
                    </div>
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Pembayaran</dt>
                      <dd className="font-display font-extrabold">
                        {paymentMethodLabel(order.paymentMethod)}
                      </dd>
                    </div>
                  </dl>
                  {(order.paymentAccountNumber ||
                    (order.paymentMethod === "qris" && order.paymentQrImage)) &&
                    order.status !== "awaiting_payment" && (
                      <p className="rounded-xl bg-[var(--soft)] px-4 py-3 text-sm">
                        Tujuan pembayaran: {paymentMethodLabel(order.paymentMethod)}
                        {order.paymentMethod === "bank" && order.paymentBankName
                          ? ` · ${order.paymentBankName}`
                          : ""}{" "}
                        {order.paymentMethod === "qris"
                          ? `a.n. ${order.paymentAccountName}`
                          : `· ${order.paymentAccountNumber} a.n. ${order.paymentAccountName}`}{" "}
                        · {fmtRp(order.totalPrice)}
                      </p>
                    )}
                  {order.adminNote && (
                    <p className="rounded-xl bg-[var(--soft)] px-4 py-3 text-sm">
                      <strong>Catatan admin:</strong> {order.adminNote}
                    </p>
                  )}
                  {order.status === "refunded" && (
                    <p className="rounded-xl bg-[var(--soft)] px-4 py-3 text-sm">
                      Refund {fmtRp(order.refundAmount)} via{" "}
                      {order.refundMethod === "balance"
                        ? "saldo pengiklan"
                        : "transfer manual"}
                      {order.refundNote ? ` · ${order.refundNote}` : ""}
                    </p>
                  )}
                  {order.assignedTaskId !== null && (
                    <div className="rounded-2xl border border-[var(--border)] p-4">
                      <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
                        <span>Progres pengerjaan pekerja</span>
                        <span>
                          {order.progressApproved.toLocaleString("id-ID")} /{" "}
                          {order.quantity.toLocaleString("id-ID")} selesai
                        </span>
                      </p>
                      <div className="mt-2">
                        <ProgressBar
                          pct={
                            order.quantity > 0
                              ? Math.round((order.progressApproved / order.quantity) * 100)
                              : 0
                          }
                        />
                      </div>
                      <p className="mt-2 text-xs text-[var(--dim)]">
                        Pesanan dibuka sebagai tugas untuk pekerja setelah pembayaran
                        terverifikasi. {order.progressSubmitted} bukti sedang ditinjau
                        admin; status berubah menjadi Selesai saat target tercapai.
                      </p>
                    </div>
                  )}
                  {order.status === "awaiting_payment" && (
                    <div className="rounded-2xl border border-[var(--border)] p-4">
                      <p className="font-display text-sm font-bold">
                        Bayar {fmtRp(order.totalPrice)} lalu unggah foto bukti pembayaran
                      </p>
                      <div className="mt-3 flex flex-col gap-3">
                        {hasSnapshotDestination ? (
                          <PaymentDestination
                            method={order.paymentMethod ?? ""}
                            accountName={order.paymentAccountName}
                            accountNumber={order.paymentAccountNumber}
                            bankName={order.paymentBankName}
                            qrImage={order.paymentQrImage}
                            amount={order.totalPrice}
                          />
                        ) : draftDestination ? (
                          <PaymentDestination
                            method={draftDestination.method}
                            accountName={draftDestination.accountName}
                            accountNumber={draftDestination.accountNumber}
                            bankName={draftDestination.bankName}
                            qrImage={draftDestination.qrImage}
                            amount={order.totalPrice}
                          />
                        ) : paymentMethods.length === 0 ? (
                          <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-700 dark:text-amber-400">
                            Admin belum mengaktifkan metode pembayaran. Hubungi admin lewat
                            halaman Dukungan untuk tujuan pembayaran pesanan ini.
                          </p>
                        ) : (
                          <p className="text-sm text-[var(--dim)]">
                            Pilih metode pembayaran di bawah untuk melihat detail tujuan
                            pembayarannya.
                          </p>
                        )}
                        {instructions && (hasSnapshotDestination || draftDestination) && (
                          <p className="whitespace-pre-line rounded-xl bg-[var(--soft)] px-4 py-3 text-sm leading-relaxed">
                            {instructions}
                          </p>
                        )}
                      </div>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {!fixedMethod && (
                          <div>
                            <label
                              htmlFor={`pay-method-${order.id}`}
                              className="mb-1.5 block text-sm font-bold"
                            >
                              Metode pembayaran
                            </label>
                            <select
                              id={`pay-method-${order.id}`}
                              aria-label={`Metode pembayaran pesanan ${order.orderCode}`}
                              className="input"
                              value={draft.method ?? ""}
                              onChange={(e) =>
                                setProofDrafts((d) => ({
                                  ...d,
                                  [order.id]: {
                                    ...draft,
                                    method: e.target.value
                                      ? (e.target.value as TransferMethod)
                                      : null,
                                  },
                                }))
                              }
                              disabled={paymentMethods.length === 0}
                            >
                              <option value="">Pilih metode pembayaran</option>
                              {paymentMethods.map((m) => (
                                <option key={m.method} value={m.method}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className={fixedMethod ? "sm:col-span-2" : ""}>
                          <PaymentProofUpload
                            id={`pay-proof-${order.id}`}
                            label="Foto bukti pembayaran"
                            ariaLabel={`Unggah foto bukti pembayaran pesanan ${order.orderCode}`}
                            value={draft.proof}
                            disabled={!canSubmitProof}
                            onChange={(proof) =>
                              setProofDrafts((d) => ({
                                ...d,
                                [order.id]: { ...draft, proof },
                              }))
                            }
                            onError={(message) => ctx.toast(message, "error")}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy || !canSubmitProof || !draft.proof}
                        className="btn-primary mt-4 !px-4 !py-2 text-sm"
                        aria-label={`Kirim bukti pembayaran pesanan ${order.orderCode}`}
                        onClick={() => void submitProof(order)}
                      >
                        <ReceiptText size={15} /> Kirim Bukti Pembayaran
                      </button>
                    </div>
                  )}
                  {order.status === "awaiting_verification" && (
                    <div className="rounded-xl bg-violet-500/10 px-4 py-3 text-sm font-semibold text-violet-600 dark:text-violet-400">
                      <p>
                        Foto bukti pembayaran via{" "}
                        {paymentMethodLabel(order.paymentMethod)} sudah terkirim
                        {order.paymentSubmittedAt
                          ? ` (${fmtDateTime(order.paymentSubmittedAt)})`
                          : ""}
                        . Pesanan diproses setelah admin memverifikasi pembayaran.
                      </p>
                      <PaymentProofView
                        proof={order.paymentProof}
                        alt={`Foto bukti pembayaran pesanan ${order.orderCode}`}
                      />
                    </div>
                  )}
                  {order.status !== "awaiting_payment" &&
                    order.status !== "awaiting_verification" &&
                    order.paymentProof.startsWith("data:image/") && (
                      <PaymentProofView
                        proof={order.paymentProof}
                        alt={`Foto bukti pembayaran pesanan ${order.orderCode}`}
                      />
                    )}
                  <OrderHistoryList order={order} />
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Megaphone size={24} />}
            title="Belum ada pesanan"
            body="Pilih layanan Instagram, TikTok, YouTube, atau Telegram, masukkan link target dan jumlah, lalu checkout. Pembayaran manual diverifikasi admin sebelum pesanan diproses."
            action={
              <button
                type="button"
                onClick={() => {
                  setPaymentChoice(null);
                  setShowCreate(true);
                }}
                className="btn-primary mt-3"
              >
                <Plus size={17} /> Pesan Layanan
              </button>
            }
          />
        )}
      </section>

      {ctx.state.campaigns.length > 0 && (
        <section className="mt-8">
          <SectionTitle title="Kampanye lama saya" />
          <p className="mb-4 text-sm text-[var(--dim)]">
            Kampanye dari sistem sebelumnya. Kampanye aktif tetap berjalan sampai selesai, atau
            bisa dibatalkan untuk refund bagian yang belum terpenuhi.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {ctx.state.campaigns.map((c) => {
              const meta = platformMeta(c.platform);
              const pct = c.quantity > 0 ? Math.round((c.fulfilled / c.quantity) * 100) : 0;
              const refundEstimate = Math.max(0, (c.quantity - c.fulfilled) * c.unitPrice);
              return (
                <article key={c.id} className="card fade-up flex flex-col gap-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className="flex h-12 w-12 items-center justify-center rounded-2xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={c.platform} size={24} />
                    </span>
                    <CampaignStatusBadge status={c.status} />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold">{c.serviceLabel}</h3>
                    <a
                      href={c.targetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 flex items-center gap-1 break-all text-sm font-semibold text-[var(--accent)] hover:underline"
                    >
                      {c.targetUrl} <ExternalLink size={13} className="shrink-0" />
                    </a>
                    <p className="mt-1 text-xs text-[var(--dim)]">
                      Dibuat {fmtDateTime(c.createdAt)}
                      {c.finishedAt ? ` · selesai/dibatalkan ${fmtDateTime(c.finishedAt)}` : ""}
                    </p>
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-sm font-semibold">
                      <span>
                        {c.fulfilled.toLocaleString("id-ID")} / {c.quantity.toLocaleString("id-ID")} terpenuhi
                      </span>
                      <span className="text-[var(--dim)]">{pct}%</span>
                    </div>
                    <ProgressBar pct={pct} />
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Total biaya</dt>
                      <dd className="font-display font-extrabold">{fmtRp(c.totalCost)}</dd>
                    </div>
                    <div className="rounded-xl bg-[var(--soft)] p-3">
                      <dt className="text-xs text-[var(--dim)]">Sudah dikembalikan</dt>
                      <dd className="font-display font-extrabold">{fmtRp(c.refundedAmount)}</dd>
                    </div>
                  </dl>
                  {c.status === "active" &&
                    (confirmCancelId === c.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="w-full text-sm font-semibold">
                          Batalkan kampanye ini? Bagian belum terpenuhi (perkiraan {fmtRp(refundEstimate)})
                          kembali ke saldo pengiklan. Bukti yang sudah terkirim tetap ditinjau admin.
                        </p>
                        <button
                          type="button"
                          className="btn-primary !px-4 !py-2 text-sm"
                          onClick={async () => {
                            const result = await ctx.run(() =>
                              api.cancelCampaign({ token: ctx.token, campaignId: c.id }),
                            );
                            if (result.success) setConfirmCancelId(null);
                          }}
                        >
                          Ya, batalkan & refund
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-4 !py-2 text-sm"
                          onClick={() => setConfirmCancelId(null)}
                        >
                          Kembali
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost self-start !px-4 !py-2 text-sm"
                        onClick={() => setConfirmCancelId(c.id)}
                      >
                        <CircleX size={15} /> Batalkan & refund sisa
                      </button>
                    ))}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {ctx.state.advertiserTransactions.length > 0 && (
        <section className="card mt-6 p-6">
          <SectionTitle title="Riwayat saldo pengiklan" />
          <ul className="divide-y divide-[var(--border)]">
            {ctx.state.advertiserTransactions.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--soft)] text-[var(--accent)]">
                  {t.type === "top_up" ? (
                    <Wallet size={18} />
                  ) : t.type === "campaign_refund" || t.type === "order_refund" ? (
                    <Coins size={18} />
                  ) : (
                    <Megaphone size={18} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{t.description}</p>
                  <p className="text-xs text-[var(--dim)]">{fmtDateTime(t.createdAt)}</p>
                </div>
                <span
                  className={`font-display text-sm font-extrabold ${t.amount >= 0 ? "text-emerald-500" : "text-rose-500"}`}
                >
                  {t.amount >= 0 ? "+" : "−"}
                  {fmtRp(t.amount)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AdminPage({ ctx }: { ctx: Ctx }) {
  const admin = ctx.state.admin;
  const [platform, setPlatform] = useState<"instagram" | "tiktok" | "youtube" | "telegram">("instagram");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [reward, setReward] = useState("750");
  const [estMinutes, setEstMinutes] = useState("2");
  const [targetUrl, setTargetUrl] = useState("");
  const [proofHint, setProofHint] = useState("");
  const [quota, setQuota] = useState("");
  const [popular, setPopular] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<
    Record<
      number,
      { title: string; reward: string; url: string; quota: string; active: boolean; popular: boolean }
    >
  >({});
  const [minInput, setMinInput] = useState<string>(() => String(ctx.state.settings.minWithdraw));
  const [publicUrlInput, setPublicUrlInput] = useState<string>(() => ctx.state.settings.publicBaseUrl);
  const [supportEmailInput, setSupportEmailInput] = useState<string>(() => ctx.state.settings.supportEmail);
  const [supportTelegramInput, setSupportTelegramInput] = useState<string>(
    () => ctx.state.settings.supportTelegramUrl,
  );
  const [linkedNotes, setLinkedNotes] = useState<Record<number, string>>({});
  const [linkedPublicChecked, setLinkedPublicChecked] = useState<
    Record<number, boolean>
  >({});
  const [submissionSearch, setSubmissionSearch] = useState("");
  // Which worker's proof list is open in the review section. null = first
  // worker by default; -1 = all closed. Only one worker opens at a time so
  // proofs never mix between workers.
  const [expandedWorkerId, setExpandedWorkerId] = useState<number | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [selectedAdminTicketId, setSelectedAdminTicketId] = useState<number | null>(null);
  const [adminTicketFilter, setAdminTicketFilter] = useState("all");
  const [adminTicketSearch, setAdminTicketSearch] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [txFilter, setTxFilter] = useState("all");
  const [orderFilter, setOrderFilter] = useState("all");
  const [orderNotes, setOrderNotes] = useState<Record<number, string>>({});
  const [confirmRefundId, setConfirmRefundId] = useState<number | null>(null);
  const [refundDrafts, setRefundDrafts] = useState<
    Record<number, { amount: string; method: "balance" | "manual_transfer"; note: string }>
  >({});
  const [serviceDrafts, setServiceDrafts] = useState<
    Record<
      number,
      {
        name: string;
        description: string;
        pricePer1000: string;
        minQuantity: string;
        maxQuantity: string;
        targetHint: string;
        active: boolean;
      }
    >
  >({});
  const [confirmDeleteServiceId, setConfirmDeleteServiceId] = useState<number | null>(null);
  const [newServicePlatform, setNewServicePlatform] = useState<
    "instagram" | "tiktok" | "youtube" | "telegram"
  >("instagram");
  const [newServiceName, setNewServiceName] = useState("");
  const [newServiceDescription, setNewServiceDescription] = useState("");
  const [newServicePrice, setNewServicePrice] = useState("");
  const [newServiceMin, setNewServiceMin] = useState("10");
  const [newServiceMax, setNewServiceMax] = useState("10000");
  const [withdrawalProofs, setWithdrawalProofs] = useState<Record<number, string>>({});
  const [assignRewards, setAssignRewards] = useState<Record<number, string>>({});
  const [newServiceHint, setNewServiceHint] = useState("");
  const [topupInstructionsInput, setTopupInstructionsInput] = useState<string>(
    () => ctx.state.settings.topupInstructions,
  );
  const [paymentMethodDrafts, setPaymentMethodDrafts] = useState<
    Record<
      string,
      {
        accountName: string;
        accountNumber: string;
        bankName: string;
        qrImage: string;
        active: boolean;
      }
    >
  >({});

  if (!admin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={24} />}
        title="Khusus admin"
        body="Panel ini hanya untuk akun admin SocialBoost."
        action={
          <button type="button" onClick={() => ctx.go("dashboard")} className="btn-primary mt-3">
            Kembali ke Dashboard
          </button>
        }
      />
    );
  }

  async function createTask(e: FormEvent) {
    e.preventDefault();
    if (title.trim().length < 3) return ctx.toast("Judul tugas wajib diisi.", "error");
    if (description.trim().length < 5) return ctx.toast("Deskripsi wajib diisi.", "error");
    const rewardNum = Number(reward) || 0;
    if (rewardNum < 50) return ctx.toast("Reward minimal Rp50.", "error");
    setBusy(true);
    const result = await ctx.run(() =>
      api.adminCreateTask({
        token: ctx.token,
        platform,
        title: title.trim(),
        description: description.trim(),
        reward: rewardNum,
        estMinutes: Math.max(1, Number(estMinutes) || 1),
        targetUrl: targetUrl.trim(),
        proofHint: proofHint.trim(),
        popular,
        quota: Number(quota) || 0,
      }),
    );
    setBusy(false);
    if (result.success) {
      setTitle("");
      setDescription("");
      setTargetUrl("");
      setProofHint("");
      setQuota("");
      setPopular(false);
    }
  }

  function draftFor(task: Task) {
    return (
      drafts[task.id] ?? {
        title: task.title,
        reward: String(task.reward),
        url: task.targetUrl,
        quota: task.quota > 0 ? String(task.quota) : "",
        active: task.active === 1,
        popular: task.popular === 1,
      }
    );
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    const value = Number(minInput.replace(/[^0-9]/g, "")) || 0;
    if (value < 10000) return ctx.toast("Minimum withdraw paling rendah Rp10.000.", "error");
    const result = await ctx.run(() =>
      api.adminUpdateSettings({ token: ctx.token, minWithdraw: value }),
    );
    if (result.success) setMinInput(String(value));
  }

  async function savePublicUrl(e: FormEvent) {
    e.preventDefault();
    const publicBaseUrl = publicUrlInput.trim();
    if (publicBaseUrl && !/^https:\/\//i.test(publicBaseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(publicBaseUrl)) {
      return ctx.toast("URL publik harus diawali https://", "error");
    }
    const result = await ctx.run(() =>
      api.adminUpdatePublicUrl({ token: ctx.token, publicBaseUrl }),
    );
    if (result.success) setPublicUrlInput(publicBaseUrl);
  }

  async function saveSupportEmail(e: FormEvent) {
    e.preventDefault();
    const supportEmail = supportEmailInput.trim();
    if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
      return ctx.toast("Format email support tidak valid.", "error");
    }
    const result = await ctx.run(() =>
      api.adminUpdateSupportEmail({ token: ctx.token, supportEmail }),
    );
    if (result.success) setSupportEmailInput(supportEmail);
  }

  async function saveSupportTelegram(e: FormEvent) {
    e.preventDefault();
    const supportTelegramUrl = supportTelegramInput.trim();
    const result = await ctx.run(() =>
      api.adminUpdateSupportTelegram({ token: ctx.token, supportTelegramUrl }),
    );
    if (result.success) {
      // Show the canonical link the server stored (username -> t.me URL).
      setSupportTelegramInput(
        supportTelegramUrl
          ? supportTelegramUrl
              .replace(/^@/, "")
              .replace(/^(t\.me|telegram\.me)\//i, "https://t.me/")
              .replace(/^https:\/\/telegram\.me\//i, "https://t.me/")
              .replace(/\/+$/, "")
              .replace(/^(?!https:\/\/)/, "https://t.me/")
          : "",
      );
    }
  }

  function paymentMethodDraftFor(method: PaymentMethodInfo) {
    return (
      paymentMethodDrafts[method.method] ?? {
        accountName: method.accountName,
        accountNumber: method.accountNumber,
        bankName: method.bankName,
        qrImage: method.qrImage,
        active: method.active,
      }
    );
  }

  async function savePaymentMethod(method: PaymentMethodInfo) {
    const draft = paymentMethodDraftFor(method);
    const label = method.label;
    if (draft.active) {
      if (draft.accountName.trim().length < 2) {
        return ctx.toast(
          `Nama pemilik akun ${label} wajib diisi sebelum metode diaktifkan.`,
          "error",
        );
      }
      if (
        method.method !== "qris" &&
        draft.accountNumber.replace(/[^0-9]/g, "").length < 5
      ) {
        return ctx.toast(
          `Nomor ${method.method === "bank" ? "rekening" : "akun/HP"} ${label} wajib diisi (minimal 5 digit) sebelum metode diaktifkan.`,
          "error",
        );
      }
      if (method.method === "bank" && draft.bankName.trim().length < 2) {
        return ctx.toast("Nama bank wajib diisi sebelum metode Bank diaktifkan.", "error");
      }
    }
    // QRIS: accountNumber carries the optional QRIS payload string used
    // for automatic amounts. Reject a malformed payload here (and again
    // on the server) so buyers never get a broken dynamic QR.
    const qrisPayload =
      method.method === "qris" ? draft.accountNumber.replace(/\s+/g, "") : "";
    if (qrisPayload && !isValidQrisPayload(qrisPayload)) {
      return ctx.toast(
        "Kode payload QRIS tidak valid. Kosongkan untuk memakai QRIS bawaan ULTRAMANSHOP, atau tempel payload QRIS yang benar (diawali 000201 dan diakhiri kode CRC 4 karakter).",
        "error",
      );
    }
    setBusy(true);
    const result = await ctx.run(() =>
      api.adminUpdatePaymentMethod({
        token: ctx.token,
        method: method.method as TransferMethod,
        accountName: draft.accountName.trim(),
        accountNumber: method.method === "qris" ? qrisPayload : draft.accountNumber.trim(),
        bankName: method.method === "bank" ? draft.bankName.trim() : "",
        qrImage: method.method === "qris" ? draft.qrImage : "",
        active: draft.active,
      }),
    );
    setBusy(false);
    if (result.success) {
      setPaymentMethodDrafts((d) => {
        const next = { ...d };
        delete next[method.method];
        return next;
      });
    }
  }

  const filteredUsers = admin.users.filter(
    (u) =>
      !userSearch.trim() ||
      u.name.toLowerCase().includes(userSearch.trim().toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.trim().toLowerCase()),
  );
  const filteredTx = admin.recentTransactions.filter(
    (t) => txFilter === "all" || t.type === txFilter,
  );
  // Pending task proofs grouped per worker, so admin reviews one worker at
  // a time instead of one mixed list. Search matches worker name/email,
  // linked username, task title, or proof text.
  const submissionGroups = (() => {
    const query = submissionSearch.trim().toLowerCase();
    const byWorker = new Map<
      number,
      {
        userId: number;
        userName: string;
        userEmail: string;
        items: typeof admin.submissions;
      }
    >();
    for (const item of admin.submissions) {
      const group = byWorker.get(item.userId) ?? {
        userId: item.userId,
        userName: item.userName,
        userEmail: item.userEmail,
        items: [],
      };
      group.items.push(item);
      byWorker.set(item.userId, group);
    }
    const groups = [...byWorker.values()];
    if (!query) return groups;
    return groups.filter(
      (group) =>
        group.userName.toLowerCase().includes(query) ||
        group.userEmail.toLowerCase().includes(query) ||
        group.items.some(
          (item) =>
            item.linkedUsername.toLowerCase().includes(query.replace(/^@/, "")) ||
            item.taskTitle.toLowerCase().includes(query) ||
            item.proof.toLowerCase().includes(query),
        ),
    );
  })();
  const filteredOrders = admin.orders.filter(
    (o) => orderFilter === "all" || o.status === orderFilter,
  );
  const selectedAdminTicket =
    admin.tickets.find((ticket) => ticket.id === selectedAdminTicketId) ?? null;
  const filteredAdminTickets = admin.tickets.filter((ticket) => {
    if (adminTicketFilter !== "all" && ticket.status !== adminTicketFilter) return false;
    const query = adminTicketSearch.trim().toLowerCase();
    if (!query) return true;
    return (
      ticket.subject.toLowerCase().includes(query) ||
      ticket.name.toLowerCase().includes(query) ||
      ticket.email.toLowerCase().includes(query) ||
      ticketCategoryLabel(ticket.category).toLowerCase().includes(query)
    );
  });

  function serviceDraftFor(service: State["services"][number]) {
    return (
      serviceDrafts[service.id] ?? {
        name: service.name,
        description: service.description,
        pricePer1000: String(service.pricePer1000),
        minQuantity: String(service.minQuantity),
        maxQuantity: String(service.maxQuantity),
        targetHint: service.targetHint,
        active: service.active === 1,
      }
    );
  }

  async function createService(e: FormEvent) {
    e.preventDefault();
    const price = Number(newServicePrice) || 0;
    const minQ = Number(newServiceMin) || 0;
    const maxQ = Number(newServiceMax) || 0;
    if (newServiceName.trim().length < 3) {
      return ctx.toast("Nama layanan minimal 3 karakter.", "error");
    }
    if (price < 1000) return ctx.toast("Harga per 1.000 minimal Rp1.000.", "error");
    if (minQ < 1 || maxQ < minQ) {
      return ctx.toast(
        "Jumlah maksimal harus lebih besar atau sama dengan jumlah minimal.",
        "error",
      );
    }
    if (maxQ > 10000) {
      return ctx.toast(
        "Jumlah maksimal paling tinggi 10.000 karena pemenuhan dilakukan manual oleh admin/pekerja.",
        "error",
      );
    }
    setBusy(true);
    const result = await ctx.run(() =>
      api.adminCreateService({
        token: ctx.token,
        platform: newServicePlatform,
        name: newServiceName.trim(),
        description: newServiceDescription.trim(),
        pricePer1000: price,
        minQuantity: minQ,
        maxQuantity: maxQ,
        targetHint: newServiceHint.trim(),
      }),
    );
    setBusy(false);
    if (result.success) {
      setNewServiceName("");
      setNewServiceDescription("");
      setNewServicePrice("");
      setNewServiceHint("");
    }
  }

  return (
    <div className="fade-up">
      <div className="flex items-center gap-3">
        <span className="grad flex h-11 w-11 items-center justify-center rounded-2xl text-white">
          <ShieldCheck size={21} />
        </span>
        <div>
          <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Panel Admin</h1>
          <p className="text-sm text-[var(--dim)]">
            Kelola tugas, verifikasi bukti, atur reward & minimum withdraw, periksa transaksi, dan kelola pengguna.
          </p>
        </div>
      </div>

      <AdminAlertsCard ctx={ctx} showButton={false} />

      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Statistik website">
        {[
          { label: "Total pengguna", value: `${admin.totalUsers}` },
          { label: "Tugas aktif / total", value: `${admin.activeTasks}/${admin.totalTasks}` },
          { label: "Bukti Pending", value: `${admin.submissions.length}` },
          {
            label: "Penautan akun menunggu verifikasi",
            value: `${admin.linkedAccountRequests.length}`,
          },
          { label: "Penarikan Pending/Processing", value: `${admin.pendingWithdrawals.length}` },
          { label: "Reward tertunda", value: fmtRp(admin.pendingRewardTotal) },
          { label: "Total saldo pengguna", value: fmtRp(admin.totalUserBalance) },
          { label: "Total sudah dibayarkan", value: fmtRp(admin.totalPaidOut) },
          {
            label: "Tiket dukungan menunggu balasan",
            value: `${admin.tickets.filter((ticket) => ticket.status === "open").length}`,
          },
          {
            label: "Menunggu verifikasi email",
            value: `${admin.alerts.unverifiedUsers}`,
          },
          {
            label: "Pesanan siap ditugaskan ke pekerja",
            value: `${admin.alerts.ordersReadyToAssign}`,
          },
        ].map((s) => (
          <div key={s.label} className="card p-5">
            <p className="font-display text-2xl font-extrabold">{s.value}</p>
            <p className="text-sm text-[var(--dim)]">{s.label}</p>
          </div>
        ))}
      </section>

      <form onSubmit={saveSettings} className="card mt-6 p-6">
        <SectionTitle title="Pengaturan platform" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="admin-min-withdraw" className="mb-1.5 block text-sm font-bold">
              Minimum withdraw (Rp)
            </label>
            <input
              id="admin-min-withdraw"
              aria-label="Minimum withdraw (Rp)"
              {...FIELDS.adminUpdateSettings.minWithdraw}
              type="text"
              inputMode="numeric"
              className="input"
              value={minInput}
              onChange={(e) => setMinInput(e.target.value.replace(/[^0-9]/g, ""))}
            />
          </div>
          <button type="submit" className="btn-primary">
            Simpan Pengaturan
          </button>
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Berlaku langsung untuk semua pengguna, paling rendah Rp10.000. Bonus referral saat ini {fmtRp(ctx.state.settings.referralBonus)} per teman aktif.
        </p>
      </form>

      <form onSubmit={savePublicUrl} className="card mt-6 p-6">
        <SectionTitle title="URL publik & link referral" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor="admin-public-url" className="mb-1.5 block text-sm font-bold">
              URL publik website
            </label>
            <input
              id="admin-public-url"
              aria-label="URL publik website"
              {...FIELDS.adminUpdatePublicUrl.publicBaseUrl}
              type="url"
              inputMode="url"
              className="input"
              placeholder="https://socialboost.example.com"
              value={publicUrlInput}
              onChange={(e) => setPublicUrlInput(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary">
            Simpan URL Publik
          </button>
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Isi setelah website benar-benar online di domain sendiri — link referral setiap pengguna
          otomatis menjadi <strong className="text-[var(--text)]">URL/?ref=KODE</strong> dan membuka halaman registrasi
          dengan kode terisi. Kosongkan bila belum deploy; jangan isi URL yang belum aktif.
        </p>
      </form>

      <form onSubmit={saveSupportEmail} className="card mt-6 p-6">
        <SectionTitle title="Email support" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor="admin-support-email" className="mb-1.5 block text-sm font-bold">
              Alamat email support
            </label>
            <input
              id="admin-support-email"
              aria-label="Alamat email support"
              {...FIELDS.adminUpdateSupportEmail.supportEmail}
              type="email"
              inputMode="email"
              className="input"
              placeholder="support@contoh.com"
              value={supportEmailInput}
              onChange={(e) => setSupportEmailInput(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary">
            Simpan Email Support
          </button>
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Ditampilkan di halaman Dukungan dan footer hanya jika diisi. Kosongkan untuk menyembunyikannya —
          pengguna tetap bisa menghubungi admin lewat tiket Dukungan.
        </p>
      </form>

      <form onSubmit={saveSupportTelegram} className="card mt-6 p-6">
        <SectionTitle title="Telegram dukungan resmi" />
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <label htmlFor="admin-support-telegram" className="mb-1.5 block text-sm font-bold">
              Link atau username Telegram resmi SocialBoost
            </label>
            <input
              id="admin-support-telegram"
              aria-label="Link atau username Telegram resmi SocialBoost"
              {...FIELDS.adminUpdateSupportTelegram.supportTelegramUrl}
              type="text"
              inputMode="url"
              className="input"
              placeholder="@username atau https://t.me/username"
              value={supportTelegramInput}
              onChange={(e) => setSupportTelegramInput(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary">
            Simpan Telegram Dukungan
          </button>
          <TelegramSupportButton url={ctx.state.settings.supportTelegramUrl} />
        </div>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Isi username atau link Telegram resmi SocialBoost agar tombol <strong className="text-[var(--text)]">Chat Telegram</strong>{" "}
          tampil di halaman Dukungan dan langsung membuka Telegram tersebut. Secara bawaan sudah
          terisi Telegram resmi SocialBoost https://t.me/socialboostind; ganti bila perlu, atau
          kosongkan untuk menyembunyikan tombolnya.
        </p>
      </form>

      <section className="card mt-6 p-6" aria-label="Metode Pembayaran">
        <SectionTitle title="Metode Pembayaran" />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Nomor rekening / akun pembayaran kamu. Saat pembeli checkout dan memilih metode
          (DANA, GoPay, OVO, Bank, atau QRIS), nama pemilik, nomor tujuan atau gambar QRIS, dan
          total harga tampil otomatis sesuai metode yang dipilih — pembeli tidak mengetik nomor
          rekening. QRIS sudah terisi gambar QRIS kamu (ULTRAMANSHOP) dan aktif, dan
          nominalnya terisi otomatis saat pembeli scan — pembeli tidak mengetik jumlah,
          jadi tidak ada kelebihan/kekurangan bayar. Kamu bisa mengganti gambarnya atau
          menonaktifkannya kapan saja di bawah; kalau gambar QRIS diganti, isi juga kode
          payload QRIS barunya supaya nominal otomatisnya tetap ke merchant yang benar. Metode yang
          dinonaktifkan tidak tampil saat checkout. Detail yang tampil tersimpan bersama
          pesanan, jadi perubahan di sini hanya berlaku untuk pesanan baru.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          {TRANSFER_METHODS.map((meta) => {
            const method = ctx.state.paymentMethods.find((m) => m.method === meta.id) ?? {
              method: meta.id,
              label: meta.label,
              accountName: "",
              accountNumber: "",
              bankName: "",
              qrImage: meta.id === "qris" ? "default" : "",
              active: false,
            };
            const draft = paymentMethodDraftFor(method);
            const setDraft = (patch: Partial<typeof draft>) =>
              setPaymentMethodDrafts((d) => ({
                ...d,
                [meta.id]: { ...paymentMethodDraftFor(method), ...patch },
              }));
            const methodUsable =
              method.active &&
              Boolean(method.accountName.trim()) &&
              (meta.id === "qris" || Boolean(method.accountNumber.trim()));
            return (
              <form
                key={meta.id}
                className="rounded-2xl border border-[var(--border)] p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void savePaymentMethod(method);
                }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {meta.id === "qris" && (
                    <span className="grad flex h-8 w-8 items-center justify-center rounded-xl text-white">
                      <QrCode size={17} />
                    </span>
                  )}
                  <h3 className="font-display text-base font-extrabold">{meta.label}</h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      methodUsable
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-zinc-500/15 text-zinc-500"
                    }`}
                  >
                    {methodUsable ? "Aktif" : "Nonaktif"}
                  </span>
                </div>
                <div className="mt-3 grid gap-3">
                  <div>
                    <label
                      htmlFor={`pay-account-name-${meta.id}`}
                      className="mb-1.5 block text-sm font-bold"
                    >
                      {meta.id === "qris"
                        ? "Nama pemilik QRIS"
                        : `Nama pemilik akun ${meta.label}`}
                    </label>
                    <input
                      id={`pay-account-name-${meta.id}`}
                      aria-label={
                        meta.id === "qris"
                          ? "Nama pemilik QRIS"
                          : `Nama pemilik akun ${meta.label}`
                      }
                      className="input !py-2 text-sm"
                      value={draft.accountName}
                      onChange={(e) => setDraft({ accountName: e.target.value })}
                      placeholder={meta.id === "qris" ? "Contoh: ULTRAMANSHOP" : "Contoh: Adi"}
                      {...FIELDS.adminUpdatePaymentMethod.accountName}
                    />
                  </div>
                  {meta.id === "bank" && (
                    <div>
                      <label
                        htmlFor="pay-bank-name"
                        className="mb-1.5 block text-sm font-bold"
                      >
                        Nama bank
                      </label>
                      <input
                        id="pay-bank-name"
                        aria-label="Nama bank"
                        className="input !py-2 text-sm"
                        value={draft.bankName}
                        onChange={(e) => setDraft({ bankName: e.target.value })}
                        placeholder="Contoh: BCA / BRI / Mandiri / DANA Bank"
                        {...FIELDS.adminUpdatePaymentMethod.bankName}
                      />
                    </div>
                  )}
                  {meta.id === "qris" ? (
                    <div>
                      <p className="mb-1.5 text-sm font-bold">Gambar QRIS</p>
                      <img
                        src={qrisImageSrc(draft.qrImage)}
                        alt={`Kode QRIS a.n. ${draft.accountName || "ULTRAMANSHOP"}`}
                        className="w-full max-w-[240px] rounded-2xl border border-[var(--border)] bg-white"
                      />
                      <p className="mt-2 text-xs text-[var(--dim)]">
                        {draft.qrImage.startsWith("data:image/")
                          ? "Gambar QRIS hasil upload kamu. Gambar ini hanya tampil ke pembeli kalau kode payload di bawah kosong/tidak valid; kalau payload terisi, pembeli scan kode QR nominal otomatis dari payload itu."
                          : "Gambar QRIS bawaan kamu (ULTRAMANSHOP). Pembeli yang memilih QRIS scan kode QR nominal otomatis yang dibuat dari payload QRIS ini, jadi jumlahnya langsung terisi persis total belanja."}
                      </p>
                      <label
                        htmlFor="pay-qris-image"
                        className="mb-1.5 mt-3 block text-sm font-bold"
                      >
                        Ganti gambar QRIS
                      </label>
                      <input
                        id="pay-qris-image"
                        aria-label="Ganti gambar QRIS"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="input !py-2 text-sm"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
                            ctx.toast(
                              "Gambar QRIS harus berupa PNG, JPG, atau WebP.",
                              "error",
                            );
                            return;
                          }
                          void qrImageFileToDataUrl(file)
                            .then((dataUrl) => {
                              setDraft({ qrImage: dataUrl });
                              ctx.toast(
                                "Gambar QRIS baru dipilih. Tekan Simpan QRIS untuk menerapkannya.",
                              );
                            })
                            .catch(() =>
                              ctx.toast(
                                "Gambar QRIS gagal dibaca. Coba gambar PNG/JPG lain yang lebih kecil.",
                                "error",
                              ),
                            );
                        }}
                      />
                      {draft.qrImage.startsWith("data:image/") && (
                        <button
                          type="button"
                          className="btn-ghost mt-3 !px-3 !py-1.5 text-xs"
                          aria-label="Pakai gambar QRIS bawaan"
                          onClick={() => setDraft({ qrImage: "default" })}
                        >
                          Pakai gambar QRIS bawaan
                        </button>
                      )}
                      <label
                        htmlFor="pay-qris-payload"
                        className="mb-1.5 mt-4 block text-sm font-bold"
                      >
                        Kode payload QRIS (untuk nominal otomatis)
                      </label>
                      <textarea
                        id="pay-qris-payload"
                        aria-label="Kode payload QRIS untuk nominal otomatis"
                        className="input !py-2 font-mono text-xs"
                        rows={3}
                        value={draft.accountNumber}
                        onChange={(e) => setDraft({ accountNumber: e.target.value })}
                        placeholder="Kosongkan untuk QRIS bawaan ULTRAMANSHOP"
                      />
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                        Kosong = pakai payload QRIS bawaan ULTRAMANSHOP, nominal pembeli
                        terisi otomatis. Isi hanya kalau kamu mengganti gambar QRIS di atas:
                        tempel isi teks kode QR barunya (hasil scan QR dengan aplikasi
                        pembaca QR, diawali 000201) supaya nominal otomatisnya masuk ke
                        merchant yang benar. Kalau payload kosong tapi gambar diganti,
                        pembeli kembali mengetik nominal manual dari gambar statis.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <label
                        htmlFor={`pay-account-number-${meta.id}`}
                        className="mb-1.5 block text-sm font-bold"
                      >
                        {meta.id === "bank"
                          ? "Nomor rekening"
                          : `Nomor akun / nomor HP ${meta.label}`}
                      </label>
                      <input
                        id={`pay-account-number-${meta.id}`}
                        aria-label={`${meta.numberLabel} admin`}
                        className="input !py-2 text-sm"
                        value={draft.accountNumber}
                        onChange={(e) =>
                          setDraft({
                            accountNumber: e.target.value.replace(/[^0-9+\-\s]/g, ""),
                          })
                        }
                        placeholder={
                          meta.id === "bank" ? "Contoh: 1234567890" : "Contoh: 081234567890"
                        }
                        inputMode="tel"
                        {...FIELDS.adminUpdatePaymentMethod.accountNumber}
                      />
                    </div>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={draft.active}
                      onChange={(e) => setDraft({ active: e.target.checked })}
                      className="h-5 w-5 accent-[#f72585]"
                      aria-label={`Aktifkan metode ${meta.label}`}
                    />
                    Aktifkan {meta.label} saat checkout
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary mt-4 !px-4 !py-2 text-sm"
                  aria-label={`Simpan metode pembayaran ${meta.label}`}
                >
                  Simpan {meta.label}
                </button>
              </form>
            );
          })}
        </div>
      </section>

      <section className="card mt-6 p-6" aria-label="Kesiapan publik">
        <SectionTitle title="Kesiapan publik" />
        <ul className="flex flex-col gap-3">
          {(() => {
            const activeTasks = admin.allTasks.filter((t) => t.active === 1);
            const withUrl = activeTasks.filter((t) => t.targetUrl.trim()).length;
            const items: Array<{ label: string; detail: string; ready: boolean }> = [
              {
                label: "URL publik & link referral",
                detail: ctx.state.settings.publicBaseUrl
                  ? `Aktif di ${ctx.state.settings.publicBaseUrl}/?ref=KODE`
                  : "Belum diisi — website belum punya URL publik. Perlu hosting + domain + HTTPS, lalu isi URL-nya di Pengaturan platform di atas.",
                ready: Boolean(ctx.state.settings.publicBaseUrl),
              },
              {
                label: "Tautan tujuan tugas",
                detail:
                  activeTasks.length === 0
                    ? "Belum ada tugas aktif."
                    : withUrl === activeTasks.length
                      ? `Semua ${activeTasks.length} tugas aktif punya tautan tujuan.`
                      : `${withUrl} dari ${activeTasks.length} tugas aktif punya tautan tujuan. Isi tautan asli di Kelola tugas agar pengguna tahu akun/postingan mana yang dikerjakan.`,
                ready: activeTasks.length > 0 && withUrl === activeTasks.length,
              },
              {
                label: "Metode pembayaran pembeli",
                detail: (() => {
                  const active = usablePaymentMethods(ctx.state);
                  return active.length
                    ? `${active.map((m) => m.label).join(", ")} aktif — nomor tujuan / gambar QRIS tampil otomatis saat pembeli checkout.`
                    : "Belum ada metode aktif. Isi nama pemilik dan nomor DANA/GoPay/OVO/Bank, atau aktifkan QRIS, di Metode Pembayaran di atas agar pembeli bisa membayar pesanan.";
                })(),
                ready: usablePaymentMethods(ctx.state).length > 0,
              },
              {
                label: "Pembayaran withdraw",
                detail:
                  "Masih manual: admin mengirim dana ke DANA/OVO/GoPay/bank lalu menandai Completed. Belum ada payment gateway/payout otomatis.",
                ready: false,
              },
              {
                label: "Email verifikasi & reset kata sandi",
                detail:
                  "Belum ada layanan email otomatis: pengguna baru berstatus Email belum terverifikasi dan tidak bisa mengerjakan tugas/menarik saldo sampai admin memverifikasi manual di Kelola pengguna. Reset kata sandi juga manual lewat Dukungan/Telegram.",
                ready: false,
              },
              {
                label: "Email support & halaman legal",
                detail: ctx.state.settings.supportEmail
                  ? `Email support tampil di Support dan footer: ${ctx.state.settings.supportEmail}. Syarat & Ketentuan dan Kebijakan Privasi sudah tersedia dari footer dan halaman registrasi.`
                  : "Syarat & Ketentuan dan Kebijakan Privasi sudah tersedia dari footer dan registrasi. Email support belum diisi — isi di Pengaturan platform agar tampil di Support dan footer.",
                ready: Boolean(ctx.state.settings.supportEmail),
              },
              {
                label: "Keamanan akun",
                detail:
                  "Kata sandi ter-hash PBKDF2, akun terkunci setelah 5 kali gagal login, akun suspended tidak bisa login dan sesinya dicabut, saldo & status Approved hanya bisa diubah server/admin.",
                ready: true,
              },
            ];
            return items.map((item) => (
              <li key={item.label} className="flex items-start gap-3 rounded-2xl border border-[var(--border)] p-4">
                <span
                  className={`mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold ${
                    item.ready
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {item.ready ? "Siap" : "Perlu konfigurasi"}
                </span>
                <span>
                  <strong className="block text-sm">{item.label}</strong>
                  <span className="text-sm text-[var(--dim)]">{item.detail}</span>
                </span>
              </li>
            ));
          })()}
        </ul>
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle
          title={`Verifikasi penautan akun (${admin.linkedAccountRequests.length})`}
        />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Pekerja wajib menautkan akunnya per platform sebelum memulai tugas,
          dan akun yang ditautkan WAJIB publik (tidak privat). Periksa
          screenshot profilnya — username dan foto profil harus sesuai dengan
          username yang diajukan — dan centang checklist akun publik setelah
          memeriksanya dari screenshot profil dan dari akunnya langsung, lalu
          setujui atau tolak. Akun privat langsung ditolak.
        </p>
        {admin.linkedAccountRequests.length ? (
          <ul className="grid gap-4 md:grid-cols-2">
            {admin.linkedAccountRequests.map((row) => {
              const meta = platformMeta(row.platform);
              return (
                <li
                  key={row.id}
                  className="rounded-2xl border border-[var(--border)] p-4"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={row.platform} size={21} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-display font-bold">
                        {meta.label} · @{row.username}
                      </p>
                      <p className="text-sm text-[var(--dim)]">
                        {row.userName} ({row.userEmail}) · diajukan{" "}
                        {fmtDateTime(row.createdAt)}
                      </p>
                    </div>
                    <LinkedStatusBadge status={row.status} />
                  </div>
                  <div className="mt-3">
                    <ProofScreenshot
                      src={row.proofImage}
                      alt={`Screenshot profil ${meta.label} @${row.username}`}
                    />
                    <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
                      Ketuk screenshot untuk memperbesar.
                    </p>
                  </div>
                  <div className="mt-3 rounded-2xl border border-[var(--border)] p-3.5">
                    <p className="text-sm font-bold">Checklist verifikasi</p>
                    <label
                      htmlFor={`linked-public-check-${row.id}`}
                      className="mt-2 flex cursor-pointer items-start gap-2.5 text-sm font-semibold"
                    >
                      <input
                        id={`linked-public-check-${row.id}`}
                        type="checkbox"
                        aria-label={`Akun publik (bukan privat) — ${meta.label} @${row.username}`}
                        checked={linkedPublicChecked[row.id] ?? false}
                        onChange={(e) =>
                          setLinkedPublicChecked((d) => ({
                            ...d,
                            [row.id]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[#f72585]"
                      />
                      <span>Akun publik (bukan privat)</span>
                    </label>
                    <p className="mt-1.5 text-xs text-[var(--dim)]">
                      Periksa dari screenshot profil dan dari akunnya langsung
                      {row.platform === "telegram"
                        ? " — akun/kanal Telegram harus bisa dilihat publik"
                        : ""}
                      . Jika akun privat, tolak penautan dengan alasan "Akun
                      privat — ubah ke publik lalu tautkan ulang".
                    </p>
                  </div>
                  <label
                    htmlFor={`linked-note-${row.id}`}
                    className="mb-1.5 mt-3 block text-sm font-bold"
                  >
                    Catatan admin (opsional)
                  </label>
                  <input
                    id={`linked-note-${row.id}`}
                    className="input"
                    value={linkedNotes[row.id] ?? ""}
                    onChange={(e) =>
                      setLinkedNotes((d) => ({ ...d, [row.id]: e.target.value }))
                    }
                    placeholder="Contoh: username di screenshot tidak terbaca"
                    {...FIELDS.adminReviewLinkedAccount.note}
                  />
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      className="btn-primary flex-1 !py-2.5 text-sm"
                      onClick={() => {
                        if (!linkedPublicChecked[row.id]) {
                          return ctx.toast(
                            "Centang checklist \"Akun publik (bukan privat)\" dulu — periksa dari screenshot profil dan dari akunnya langsung. Akun privat harus ditolak.",
                            "error",
                          );
                        }
                        return ctx.run(() =>
                          api.adminReviewLinkedAccount({
                            token: ctx.token,
                            linkedAccountId: row.id,
                            approve: true,
                            note: (linkedNotes[row.id] ?? "").trim(),
                            publicChecked: true,
                          }),
                        );
                      }}
                    >
                      <Check size={15} /> Setujui
                    </button>
                    <button
                      type="button"
                      className="btn-ghost flex-1 !py-2.5 text-sm"
                      onClick={() =>
                        ctx.run(() =>
                          api.adminReviewLinkedAccount({
                            token: ctx.token,
                            linkedAccountId: row.id,
                            approve: false,
                            note: (linkedNotes[row.id] ?? "").trim(),
                            publicChecked: linkedPublicChecked[row.id] ?? false,
                          }),
                        )
                      }
                    >
                      <CircleX size={15} /> Tolak
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn-ghost mt-2 w-full !py-2.5 text-sm"
                    onClick={() =>
                      ctx.run(() =>
                        api.adminReviewLinkedAccount({
                          token: ctx.token,
                          linkedAccountId: row.id,
                          approve: false,
                          note: "Akun privat — ubah ke publik lalu tautkan ulang",
                          publicChecked: false,
                        }),
                      )
                    }
                  >
                    <CircleX size={15} /> Tolak karena akun privat
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            Tidak ada penautan akun yang menunggu verifikasi.
          </p>
        )}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle
          title={`Bukti tugas Pending per pekerja (${admin.submissions.length})`}
        />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Bukti yang sedang ditinjau dipisahkan per pekerja. Buka satu pekerja
          untuk melihat semua tugasnya saja, cocokkan buktinya dengan akun
          tertautnya, lalu setujui atau tolak tiap bukti satu per satu.
        </p>
        {admin.submissions.length ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <div className="relative min-w-[240px] flex-1">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]"
                />
                <input
                  aria-label="Cari pekerja atau username tertaut"
                  className="input !rounded-full !pl-10"
                  value={submissionSearch}
                  onChange={(e) => setSubmissionSearch(e.target.value)}
                  placeholder="Cari nama pekerja atau username tertaut…"
                />
              </div>
              <p className="text-sm font-semibold text-[var(--dim)]">
                {admin.submissions.length} bukti dari{" "}
                {new Set(admin.submissions.map((item) => item.userId)).size}{" "}
                pekerja sedang ditinjau
              </p>
            </div>
            {submissionGroups.length ? (
              <ul className="flex flex-col gap-3">
                {submissionGroups.map((group, groupIndex) => {
                  const expanded =
                    expandedWorkerId === group.userId ||
                    (expandedWorkerId === null && groupIndex === 0);
                  const linkedSummary = [
                    ...new Map(
                      group.items
                        .filter((item) => item.linkedUsername)
                        .map((item) => [
                          `${item.platform}:${item.linkedUsername}`,
                          `${platformMeta(item.platform).label} @${item.linkedUsername}`,
                        ]),
                    ).values(),
                  ];
                  return (
                    <li
                      key={group.userId}
                      className="overflow-hidden rounded-2xl border border-[var(--border)]"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedWorkerId(expanded ? -1 : group.userId)
                        }
                        className="flex w-full flex-wrap items-center gap-3 p-4 text-left transition hover:bg-[var(--soft)]"
                      >
                        <span className="grad flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-display text-base font-extrabold text-white">
                          {group.userName.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="min-w-[180px] flex-1">
                          <span className="block font-display font-bold">
                            {group.userName}
                          </span>
                          <span className="block text-sm text-[var(--dim)]">
                            {group.userEmail}
                            {linkedSummary.length
                              ? ` · akun tertaut: ${linkedSummary.join(", ")}`
                              : " · belum ada akun tertaut pada bukti ini"}
                          </span>
                        </span>
                        <span className="rounded-full bg-violet-500/15 px-3 py-1 text-xs font-extrabold text-violet-600 dark:text-violet-400">
                          {group.items.length} tugas ditinjau
                        </span>
                        <ChevronDown
                          size={18}
                          className={`shrink-0 text-[var(--dim)] transition-transform ${expanded ? "rotate-180" : ""}`}
                        />
                      </button>
                      {expanded && (
                        <ul className="flex flex-col gap-3 border-t border-[var(--border)] p-4">
                          {group.items.map((item) => (
                            <li
                              key={item.id}
                              className="rounded-2xl border border-[var(--border)] p-4"
                            >
                              <div className="flex flex-wrap items-start gap-4">
                                <span
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                                  style={{
                                    background: platformMeta(item.platform).soft,
                                    color: platformMeta(item.platform).color,
                                  }}
                                >
                                  <PlatformIcon platform={item.platform} size={21} />
                                </span>
                                <div className="min-w-[200px] flex-1">
                                  <p className="font-display font-bold">
                                    {item.taskTitle}
                                  </p>
                                  <p className="text-sm text-[var(--dim)]">
                                    {platformMeta(item.platform).label} · status:{" "}
                                    <strong className="text-[var(--text)]">
                                      Pending (sedang ditinjau)
                                    </strong>
                                    {item.submittedAt
                                      ? ` · bukti dikirim ${fmtDateTime(item.submittedAt)}`
                                      : ""}
                                  </p>
                                  <p className="mt-1 text-sm text-[var(--dim)]">
                                    Akun tertaut:{" "}
                                    {item.linkedUsername ? (
                                      <strong className="text-[var(--text)]">
                                        @{item.linkedUsername}
                                      </strong>
                                    ) : (
                                      "belum ada (bukti lama sebelum penautan wajib)"
                                    )}
                                  </p>
                                  <p className="mt-1 break-words text-sm text-[var(--dim)]">
                                    Bukti:{" "}
                                    {/^https?:\/\//i.test(item.proof) ? (
                                      <a
                                        href={item.proof}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-semibold text-[var(--accent)] hover:underline"
                                      >
                                        {item.proof}
                                      </a>
                                    ) : (
                                      <strong className="text-[var(--text)]">
                                        {item.proof}
                                      </strong>
                                    )}
                                  </p>
                                </div>
                                <span className="font-display font-extrabold text-[var(--accent)]">
                                  {fmtRp(item.reward)}
                                </span>
                              </div>
                              <label
                                htmlFor={`review-note-${item.id}`}
                                className="mb-1.5 mt-3 block text-sm font-bold"
                              >
                                Alasan penolakan (bila ditolak)
                              </label>
                              <input
                                id={`review-note-${item.id}`}
                                className="input"
                                value={reviewNotes[item.id] ?? ""}
                                onChange={(e) =>
                                  setReviewNotes((d) => ({
                                    ...d,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Contoh: akun tertaut belum follow akun tujuan"
                                {...FIELDS.adminReviewSubmission.note}
                              />
                              <div className="mt-3 flex gap-2">
                                <button
                                  type="button"
                                  className="btn-primary flex-1 !py-2.5 text-sm"
                                  onClick={() =>
                                    ctx.run(() =>
                                      api.adminReviewSubmission({
                                        token: ctx.token,
                                        completionId: item.id,
                                        approve: true,
                                        note: (reviewNotes[item.id] ?? "").trim(),
                                      }),
                                    )
                                  }
                                >
                                  <Check size={15} /> Approved
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost flex-1 !py-2.5 text-sm"
                                  onClick={() =>
                                    ctx.run(() =>
                                      api.adminReviewSubmission({
                                        token: ctx.token,
                                        completionId: item.id,
                                        approve: false,
                                        note: (reviewNotes[item.id] ?? "").trim(),
                                      }),
                                    )
                                  }
                                >
                                  <CircleX size={15} /> Rejected
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[var(--dim)]">
                Tidak ada pekerja yang cocok dengan pencarian.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">Tidak ada bukti yang menunggu tinjauan.</p>
        )}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle title={`Penarikan menunggu (${admin.pendingWithdrawals.length})`} />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Kirim dana manual dulu, lalu sertakan bukti transfer (upload screenshot,
          tautan bukti, atau nomor referensi transfer) sebelum menandai Completed.
          Bukti itu tampil ke pengguna di halaman Withdraw / Riwayat Transaksi.
        </p>
        {admin.pendingWithdrawals.length ? (
          <ul className="flex flex-col gap-3">
            {admin.pendingWithdrawals.map((w) => {
              const proof = withdrawalProofs[w.id] ?? "";
              const proofIsImage = proof.startsWith("data:image/");
              return (
                <li key={w.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="min-w-[220px] flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-display font-bold">
                        {fmtRp(w.amount)} ke {w.method.toUpperCase()} <StatusBadge status={w.status} />
                      </p>
                      <p className="text-sm text-[var(--dim)]">
                        {w.userName} ({w.userEmail}) · {w.accountNumber} a.n. {w.accountName}
                      </p>
                      <p className="text-xs text-[var(--dim)]">{fmtDateTime(w.createdAt)} · kirim dana manual dulu, lalu tandai Completed beserta bukti transfer</p>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`wd-proof-ref-${w.id}`} className="mb-1.5 block text-sm font-bold">
                        Bukti transfer — nomor referensi / tautan bukti
                      </label>
                      <input
                        id={`wd-proof-ref-${w.id}`}
                        aria-label={`Bukti transfer penarikan ${w.userName}`}
                        className="input"
                        value={proofIsImage ? "" : proof}
                        onChange={(e) =>
                          setWithdrawalProofs((d) => ({ ...d, [w.id]: e.target.value }))
                        }
                        placeholder="Contoh: REF123456 atau tautan bukti"
                        {...FIELDS.adminReviewWithdrawal.transferProof}
                      />
                    </div>
                    <div>
                      <label htmlFor={`wd-proof-file-${w.id}`} className="mb-1.5 block text-sm font-bold">
                        Atau upload screenshot bukti transfer
                      </label>
                      <input
                        id={`wd-proof-file-${w.id}`}
                        aria-label={`Upload screenshot bukti transfer penarikan ${w.userName}`}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="input !py-2 text-sm"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (!file) return;
                          if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
                            ctx.toast("Bukti transfer harus berupa gambar PNG, JPG, atau WebP.", "error");
                            return;
                          }
                          void proofImageFileToDataUrl(file)
                            .then((dataUrl) => {
                              setWithdrawalProofs((d) => ({ ...d, [w.id]: dataUrl }));
                              ctx.toast("Screenshot bukti transfer dipilih. Tekan Completed untuk menyimpannya.");
                            })
                            .catch(() =>
                              ctx.toast("Screenshot bukti transfer gagal dibaca. Coba gambar lain yang lebih kecil.", "error"),
                            );
                        }}
                      />
                    </div>
                  </div>
                  {proofIsImage && (
                    <div className="mt-3 max-w-sm">
                      <TransferProofView proof={proof} />
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {w.status === "pending" && (
                      <button
                        type="button"
                        className="btn-ghost !px-4 !py-2 text-sm"
                        onClick={() =>
                          ctx.run(() =>
                            api.adminReviewWithdrawal({ token: ctx.token, withdrawalId: w.id, decision: "processing", transferProof: "" }),
                          )
                        }
                      >
                        <Clock size={15} /> Processing
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-primary !px-4 !py-2 text-sm"
                      aria-label={`Completed penarikan ${w.userName}`}
                      onClick={() => {
                        if (proof.trim().length < 3) {
                          return ctx.toast(
                            "Sertakan bukti transfer dulu (upload screenshot, tautan bukti, atau nomor referensi) sebelum menandai Completed.",
                            "error",
                          );
                        }
                        return ctx.run(() =>
                          api.adminReviewWithdrawal({
                            token: ctx.token,
                            withdrawalId: w.id,
                            decision: "completed",
                            transferProof: proof.trim(),
                          }),
                        );
                      }}
                    >
                      <Check size={15} /> Completed + Bukti Transfer
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !px-4 !py-2 text-sm"
                      onClick={() =>
                        ctx.run(() =>
                          api.adminReviewWithdrawal({ token: ctx.token, withdrawalId: w.id, decision: "rejected", transferProof: "" }),
                        )
                      }
                    >
                      <CircleX size={15} /> Rejected
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">Tidak ada penarikan yang menunggu.</p>
        )}
      </section>


      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Statistik pesanan">
        {[
          { label: "Total pesanan", value: String(admin.orderStats.totalOrders) },
          { label: "Menunggu Pembayaran", value: String(admin.orderStats.awaitingPayment) },
          { label: "Menunggu Verifikasi", value: String(admin.orderStats.awaitingVerification) },
          { label: "Sedang Diproses", value: String(admin.orderStats.processing) },
          { label: "Pesanan Selesai", value: String(admin.orderStats.completed) },
          { label: "Nilai pesanan terbayar", value: fmtRp(admin.orderStats.paidValue) },
          { label: "Total refund pesanan", value: fmtRp(admin.orderStats.totalRefunded) },
          { label: "Isi saldo Pending", value: `${admin.pendingTopups.length} · ${fmtRp(admin.campaignStats.pendingTopupTotal)}` },
          { label: "Total saldo pengiklan", value: fmtRp(admin.campaignStats.totalAdvertiserBalance) },
          { label: "Kampanye lama aktif / total", value: `${admin.campaignStats.activeCampaigns}/${admin.campaignStats.totalCampaigns}` },
        ].map((stat) => (
          <div key={stat.label} className="card p-5">
            <p className="font-display text-2xl font-extrabold">{stat.value}</p>
            <p className="text-sm text-[var(--dim)]">{stat.label}</p>
          </div>
        ))}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle
          title={`Kelola pesanan (${admin.orders.length})`}
          action={
            <label className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
              Status
              <select
                aria-label="Filter status pesanan"
                value={orderFilter}
                onChange={(e) => setOrderFilter(e.target.value)}
                className="input !w-auto !py-2 text-sm"
              >
                <option value="all">Semua status</option>
                {Object.entries(ORDER_STATUS_META).map(([value, meta]) => (
                  <option key={value} value={value}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </label>
          }
        />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Pesanan diproses manual: verifikasi pembayaran dulu, lalu tugaskan pesanan ke
          pekerja agar dibuka sebagai tugas yang bisa diklaim; status mengikuti progres
          pengerjaan sampai Selesai. Refund hanya untuk pembayaran yang sudah
          terverifikasi.
        </p>
        {filteredOrders.length ? (
          <ul className="flex flex-col gap-3">
            {filteredOrders.map((order) => {
              const meta = platformMeta(order.platform);
              const note = orderNotes[order.id] ?? "";
              const refundDraft = refundDrafts[order.id] ?? {
                amount: String(order.totalPrice),
                method: "balance" as const,
                note: "",
              };
              const refundable =
                order.paymentVerifiedAt !== null &&
                ["payment_success", "processing", "completed", "failed"].includes(order.status);
              return (
                <li key={order.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={order.platform} size={20} />
                    </span>
                    <div className="min-w-[220px] flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-display text-sm font-bold">
                        {order.serviceName} <OrderStatusBadge status={order.status} />
                      </p>
                      <p className="text-xs text-[var(--dim)]">
                        {order.orderCode} · {order.userName} ({order.userEmail}) ·{" "}
                        {fmtDateTime(order.createdAt)}
                      </p>
                      <p className="mt-1 break-all text-sm">
                        Link target:{" "}
                        <a
                          href={order.targetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[var(--accent)] hover:underline"
                        >
                          {order.targetUrl}
                        </a>
                      </p>
                      <p className="mt-1 text-sm text-[var(--dim)]">
                        Jumlah {order.quantity.toLocaleString("id-ID")} · harga{" "}
                        {fmtRp(order.pricePer1000)}/1.000 · total{" "}
                        <strong className="text-[var(--text)]">{fmtRp(order.totalPrice)}</strong>
                      </p>
                      {(order.paymentAccountNumber ||
                        (order.paymentMethod === "qris" && order.paymentQrImage)) && (
                        <p className="mt-1 text-sm text-[var(--dim)]">
                          Tujuan pembayaran pesanan ini:{" "}
                          <strong className="text-[var(--text)]">
                            {paymentMethodLabel(order.paymentMethod)}
                            {order.paymentMethod === "bank" && order.paymentBankName
                              ? ` · ${order.paymentBankName}`
                              : ""}{" "}
                            {order.paymentMethod === "qris"
                              ? `a.n. ${order.paymentAccountName}`
                              : `· ${order.paymentAccountNumber} a.n. ${order.paymentAccountName}`}
                          </strong>{" "}
                          · total {fmtRp(order.totalPrice)}
                        </p>
                      )}
                      <p className="mt-1 text-sm text-[var(--dim)]">
                        Pembayaran: {paymentMethodLabel(order.paymentMethod)}
                        {order.paymentSubmittedAt
                          ? ` · bukti dikirim ${fmtDateTime(order.paymentSubmittedAt)}`
                          : ""}
                        {order.paymentVerifiedAt
                          ? ` · terverifikasi ${fmtDateTime(order.paymentVerifiedAt)}`
                          : ""}
                      </p>
                      <PaymentProofView
                        proof={order.paymentProof}
                        alt={`Foto bukti pembayaran pesanan ${order.orderCode} sebesar ${fmtRp(order.totalPrice)}`}
                      />
                      {order.adminNote && (
                        <p className="mt-1 text-sm text-[var(--dim)]">
                          Catatan admin: {order.adminNote}
                        </p>
                      )}
                      {order.status === "refunded" && (
                        <p className="mt-1 text-sm text-[var(--dim)]">
                          Refund {fmtRp(order.refundAmount)} via{" "}
                          {order.refundMethod === "balance"
                            ? "saldo pengiklan"
                            : "transfer manual"}
                          {order.refundNote ? ` · ${order.refundNote}` : ""}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-3">
                    <OrderHistoryList order={order} />
                  </div>

                  {order.assignedTaskId !== null ? (
                    <div className="mt-3 rounded-2xl border border-[var(--border)] p-4">
                      <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
                        <span>
                          Ditugaskan ke pekerja · reward {fmtRp(order.assignedReward)}/pekerja
                        </span>
                        <span>
                          {order.progressApproved.toLocaleString("id-ID")} /{" "}
                          {order.quantity.toLocaleString("id-ID")} selesai
                        </span>
                      </p>
                      <div className="mt-2">
                        <ProgressBar
                          pct={
                            order.quantity > 0
                              ? Math.round((order.progressApproved / order.quantity) * 100)
                              : 0
                          }
                        />
                      </div>
                      <p className="mt-2 text-xs text-[var(--dim)]">
                        {order.progressReserved} pekerja sudah mengklaim,{" "}
                        {order.progressSubmitted} bukti menunggu tinjauan. Status pesanan
                        berubah menjadi Selesai otomatis saat bukti yang disetujui mencapai
                        target.
                      </p>
                    </div>
                  ) : (
                    (order.status === "payment_success" || order.status === "processing") && (
                      <div className="mt-3 rounded-2xl border border-[var(--border)] p-4">
                        <p className="font-display text-sm font-bold">
                          Tugaskan pesanan ini ke pekerja
                        </p>
                        <p className="mt-1 text-sm text-[var(--dim)]">
                          Pembayaran sudah terverifikasi. Buka pesanan sebagai tugas yang
                          bisa diklaim pekerja dengan target dan jumlah sesuai pesanan (
                          {order.quantity.toLocaleString("id-ID")} unit). Status pesanan
                          mengikuti progres pengerjaan pekerja sampai Selesai.
                        </p>
                        <div className="mt-3 flex flex-wrap items-end gap-2">
                          <div>
                            <label
                              htmlFor={`assign-reward-${order.id}`}
                              className="mb-1.5 block text-sm font-bold"
                            >
                              Reward per pekerja (Rp)
                            </label>
                            <input
                              id={`assign-reward-${order.id}`}
                              aria-label={`Reward per pekerja pesanan ${order.orderCode}`}
                              {...FIELDS.adminAssignOrderToWorkers.rewardPerWorker}
                              type="text"
                              inputMode="numeric"
                              className="input !w-44 !py-2 text-sm"
                              value={assignRewards[order.id] ?? "100"}
                              onChange={(e) =>
                                setAssignRewards((d) => ({
                                  ...d,
                                  [order.id]: e.target.value.replace(/[^0-9]/g, ""),
                                }))
                              }
                            />
                          </div>
                          <button
                            type="button"
                            className="btn-primary !px-4 !py-2 text-sm"
                            aria-label={`Tugaskan pesanan ${order.orderCode} ke pekerja`}
                            onClick={() => {
                              const rewardPerWorker = Number(assignRewards[order.id] ?? "100") || 0;
                              if (rewardPerWorker < 50) {
                                return ctx.toast("Reward per pekerja minimal Rp50.", "error");
                              }
                              return ctx.run(() =>
                                api.adminAssignOrderToWorkers({
                                  token: ctx.token,
                                  orderId: order.id,
                                  rewardPerWorker,
                                }),
                              );
                            }}
                          >
                            <Users size={15} /> Tugaskan ke Pekerja
                          </button>
                        </div>
                        <p className="mt-2 text-xs text-[var(--dim)]">
                          Perkiraan total reward pekerja:{" "}
                          {fmtRp((Number(assignRewards[order.id] ?? "100") || 0) * order.quantity)}{" "}
                          dari total pembayaran pesanan {fmtRp(order.totalPrice)}.
                        </p>
                      </div>
                    )
                  )}

                  {(order.status === "awaiting_verification" ||
                    order.status === "awaiting_payment" ||
                    order.status === "payment_success" ||
                    order.status === "processing") && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <input
                        aria-label={`Catatan admin pesanan ${order.orderCode}`}
                        className="input min-w-[200px] flex-1 !py-2 text-sm"
                        value={note}
                        onChange={(e) =>
                          setOrderNotes((d) => ({ ...d, [order.id]: e.target.value }))
                        }
                        placeholder="Catatan admin (opsional, terlihat pembeli)"
                        {...FIELDS.adminUpdateOrderStatus.note}
                      />
                      {order.status === "awaiting_verification" && (
                        <>
                          <button
                            type="button"
                            className="btn-primary !px-4 !py-2 text-sm"
                            aria-label={`Verifikasi pembayaran pesanan ${order.orderCode}`}
                            onClick={() =>
                              ctx.run(() =>
                                api.adminVerifyOrderPayment({
                                  token: ctx.token,
                                  orderId: order.id,
                                  approve: true,
                                  note: note.trim(),
                                }),
                              )
                            }
                          >
                            <BadgeCheck size={15} /> Verifikasi Pembayaran
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-4 !py-2 text-sm"
                            aria-label={`Tolak bukti pembayaran pesanan ${order.orderCode}`}
                            onClick={() =>
                              ctx.run(() =>
                                api.adminVerifyOrderPayment({
                                  token: ctx.token,
                                  orderId: order.id,
                                  approve: false,
                                  note: note.trim(),
                                }),
                              )
                            }
                          >
                            <CircleX size={15} /> Tolak Bukti
                          </button>
                        </>
                      )}
                      {order.status === "payment_success" && (
                        <button
                          type="button"
                          className="btn-primary !px-4 !py-2 text-sm"
                          aria-label={`Proses pesanan ${order.orderCode}`}
                          onClick={() =>
                            ctx.run(() =>
                              api.adminUpdateOrderStatus({
                                token: ctx.token,
                                orderId: order.id,
                                status: "processing",
                                note: note.trim(),
                              }),
                            )
                          }
                        >
                          <Clock size={15} /> Sedang Diproses
                        </button>
                      )}
                      {(order.status === "payment_success" || order.status === "processing") && (
                        <button
                          type="button"
                          className="btn-ghost !px-4 !py-2 text-sm"
                          aria-label={`Tandai selesai pesanan ${order.orderCode}`}
                          onClick={() =>
                            ctx.run(() =>
                              api.adminUpdateOrderStatus({
                                token: ctx.token,
                                orderId: order.id,
                                status: "completed",
                                note: note.trim(),
                              }),
                            )
                          }
                        >
                          <Check size={15} /> Tandai Selesai
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost !px-4 !py-2 text-sm"
                        aria-label={`Tandai gagal pesanan ${order.orderCode}`}
                        onClick={() =>
                          ctx.run(() =>
                            api.adminUpdateOrderStatus({
                              token: ctx.token,
                              orderId: order.id,
                              status: "failed",
                              note: note.trim(),
                            }),
                          )
                        }
                      >
                        <CircleX size={15} /> Tandai Gagal
                      </button>
                    </div>
                  )}

                  {refundable &&
                    (confirmRefundId === order.id ? (
                      <div className="mt-3 rounded-2xl bg-[var(--soft)] p-4">
                        <p className="font-display text-sm font-bold">
                          Refund manual pesanan {order.orderCode}
                        </p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-3">
                          <div>
                            <label
                              htmlFor={`refund-amount-${order.id}`}
                              className="mb-1.5 block text-sm font-bold"
                            >
                              Nominal refund (Rp)
                            </label>
                            <input
                              id={`refund-amount-${order.id}`}
                              aria-label={`Nominal refund pesanan ${order.orderCode}`}
                              {...FIELDS.adminRefundOrder.amount}
                              type="text"
                              inputMode="numeric"
                              className="input !py-2 text-sm"
                              value={refundDraft.amount}
                              onChange={(e) =>
                                setRefundDrafts((d) => ({
                                  ...d,
                                  [order.id]: {
                                    ...refundDraft,
                                    amount: e.target.value.replace(/[^0-9]/g, ""),
                                  },
                                }))
                              }
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`refund-method-${order.id}`}
                              className="mb-1.5 block text-sm font-bold"
                            >
                              Tujuan refund
                            </label>
                            <select
                              id={`refund-method-${order.id}`}
                              aria-label={`Tujuan refund pesanan ${order.orderCode}`}
                              className="input !py-2 text-sm"
                              value={refundDraft.method}
                              onChange={(e) =>
                                setRefundDrafts((d) => ({
                                  ...d,
                                  [order.id]: {
                                    ...refundDraft,
                                    method: e.target.value as typeof refundDraft.method,
                                  },
                                }))
                              }
                            >
                              <option value="balance">Saldo pengiklan</option>
                              <option value="manual_transfer">Transfer manual (di luar sistem)</option>
                            </select>
                          </div>
                          <div>
                            <label
                              htmlFor={`refund-note-${order.id}`}
                              className="mb-1.5 block text-sm font-bold"
                            >
                              Catatan refund
                            </label>
                            <input
                              id={`refund-note-${order.id}`}
                              aria-label={`Catatan refund pesanan ${order.orderCode}`}
                              className="input !py-2 text-sm"
                              value={refundDraft.note}
                              onChange={(e) =>
                                setRefundDrafts((d) => ({
                                  ...d,
                                  [order.id]: { ...refundDraft, note: e.target.value },
                                }))
                              }
                              placeholder="Contoh: pesanan tidak bisa diproses"
                              {...FIELDS.adminRefundOrder.note}
                            />
                          </div>
                        </div>
                        <p className="mt-2 text-xs text-[var(--dim)]">
                          Maksimal {fmtRp(order.totalPrice)}. Refund ke saldo pengiklan langsung
                          masuk saldo pengguna; transfer manual berarti kamu mengirim dana sendiri
                          di luar sistem lalu mencatatnya di sini.
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="btn-primary !px-4 !py-2 text-sm"
                            aria-label={`Konfirmasi refund pesanan ${order.orderCode}`}
                            onClick={async () => {
                              const amount = Number(refundDraft.amount) || 0;
                              if (amount < 1) return ctx.toast("Nominal refund wajib diisi.", "error");
                              if (amount > order.totalPrice) {
                                return ctx.toast(
                                  `Nominal refund maksimal ${fmtRp(order.totalPrice)}.`,
                                  "error",
                                );
                              }
                              const result = await ctx.run(() =>
                                api.adminRefundOrder({
                                  token: ctx.token,
                                  orderId: order.id,
                                  amount,
                                  refundMethod: refundDraft.method,
                                  note: refundDraft.note.trim(),
                                }),
                              );
                              if (result.success) setConfirmRefundId(null);
                            }}
                          >
                            <Coins size={15} /> Ya, Refund Manual
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-4 !py-2 text-sm"
                            onClick={() => setConfirmRefundId(null)}
                          >
                            Kembali
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost mt-3 !px-4 !py-2 text-sm"
                        aria-label={`Refund pesanan ${order.orderCode}`}
                        onClick={() => setConfirmRefundId(order.id)}
                      >
                        <Coins size={15} /> Refund Manual
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {admin.orders.length
              ? "Tidak ada pesanan pada status ini."
              : "Belum ada pesanan dari pembeli."}
          </p>
        )}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle title={`Isi saldo pengiklan Pending (${admin.pendingTopups.length})`} />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Periksa bukti transfer dulu. Saldo pengiklan pengguna bertambah hanya setelah kamu menyetujui.
        </p>
        {admin.pendingTopups.length ? (
          <ul className="flex flex-col gap-3">
            {admin.pendingTopups.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--border)] p-4">
                <div className="min-w-[220px] flex-1">
                  <p className="font-display font-bold">
                    {fmtRp(t.amount)} via {paymentMethodLabel(t.method)}
                  </p>
                  <p className="text-sm text-[var(--dim)]">
                    {t.userName} ({t.userEmail}) · {fmtDateTime(t.createdAt)}
                  </p>
                  {(t.accountNumber || t.method === "qris") && (
                    <p className="text-sm text-[var(--dim)]">
                      Tujuan:{" "}
                      {t.method === "qris"
                        ? `QRIS a.n. ${t.accountName}`
                        : `${t.method === "bank" && t.bankName ? `${t.bankName} · ` : ""}${t.accountNumber} a.n. ${t.accountName}`}
                    </p>
                  )}
                  <PaymentProofView
                    proof={t.proof}
                    alt={`Foto bukti transfer isi saldo ${fmtRp(t.amount)} dari ${t.userName}`}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary !px-4 !py-2 text-sm"
                    onClick={() =>
                      ctx.run(() => api.adminReviewTopup({ token: ctx.token, topupId: t.id, approve: true }))
                    }
                  >
                    <Check size={15} /> Setujui
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !px-4 !py-2 text-sm"
                    onClick={() =>
                      ctx.run(() => api.adminReviewTopup({ token: ctx.token, topupId: t.id, approve: false }))
                    }
                  >
                    <CircleX size={15} /> Tolak
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">Tidak ada pengajuan isi saldo yang menunggu.</p>
        )}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle title="Layanan & harga (per 1.000)" />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Layanan yang bisa dipesan pembeli di halaman Kampanye. Jumlah maksimal per
          pesanan dibatasi 10.000 karena pemenuhan dilakukan manual oleh admin/pekerja.
          Total harga pesanan dihitung
          otomatis dari harga per 1.000 × jumlah ÷ 1.000 (dibulatkan ke atas). Perubahan harga
          hanya berlaku untuk pesanan baru. Layanan yang sudah pernah dipesan akan dinonaktifkan
          saat dihapus, agar riwayat pesanan tetap utuh.
        </p>
        {admin.allServices.length ? (
          <ul className="flex flex-col gap-3">
            {admin.allServices.map((service) => {
              const meta = platformMeta(service.platform);
              const draft = serviceDraftFor(service);
              return (
                <li key={service.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={service.platform} size={20} />
                    </span>
                    <div className="min-w-[180px] flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-display text-sm font-bold">
                        {service.name}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            service.active
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "bg-zinc-500/15 text-zinc-500"
                          }`}
                        >
                          {service.active ? "Aktif" : "Nonaktif"}
                        </span>
                      </p>
                      <p className="text-xs text-[var(--dim)]">
                        {meta.label} · {fmtRp(service.pricePer1000)}/1.000 · jumlah{" "}
                        {service.minQuantity.toLocaleString("id-ID")}–
                        {service.maxQuantity.toLocaleString("id-ID")}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <input
                      aria-label={`Nama layanan ${service.name}`}
                      className="input !py-2 text-sm"
                      value={draft.name}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: { ...serviceDraftFor(service), name: e.target.value },
                        }))
                      }
                      placeholder="Nama layanan"
                      {...FIELDS.adminUpdateService.name}
                    />
                    <input
                      aria-label={`Harga per 1.000 ${service.name}`}
                      {...FIELDS.adminUpdateService.pricePer1000}
                      type="text"
                      inputMode="numeric"
                      className="input !py-2 text-sm"
                      value={draft.pricePer1000}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: {
                            ...serviceDraftFor(service),
                            pricePer1000: e.target.value.replace(/[^0-9]/g, ""),
                          },
                        }))
                      }
                      placeholder="Harga per 1.000"
                    />
                    <input
                      aria-label={`Jumlah minimal ${service.name}`}
                      {...FIELDS.adminUpdateService.minQuantity}
                      type="text"
                      inputMode="numeric"
                      className="input !py-2 text-sm"
                      value={draft.minQuantity}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: {
                            ...serviceDraftFor(service),
                            minQuantity: e.target.value.replace(/[^0-9]/g, ""),
                          },
                        }))
                      }
                      placeholder="Jumlah minimal"
                    />
                    <input
                      aria-label={`Jumlah maksimal ${service.name}`}
                      {...FIELDS.adminUpdateService.maxQuantity}
                      type="text"
                      inputMode="numeric"
                      className="input !py-2 text-sm"
                      value={draft.maxQuantity}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: {
                            ...serviceDraftFor(service),
                            maxQuantity: e.target.value.replace(/[^0-9]/g, ""),
                          },
                        }))
                      }
                      placeholder="Jumlah maksimal"
                    />
                    <input
                      aria-label={`Deskripsi layanan ${service.name}`}
                      className="input !py-2 text-sm sm:col-span-2"
                      value={draft.description}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: {
                            ...serviceDraftFor(service),
                            description: e.target.value,
                          },
                        }))
                      }
                      placeholder="Deskripsi layanan"
                      {...FIELDS.adminUpdateService.description}
                    />
                    <input
                      aria-label={`Contoh link target ${service.name}`}
                      className="input !py-2 text-sm"
                      value={draft.targetHint}
                      onChange={(e) =>
                        setServiceDrafts((d) => ({
                          ...d,
                          [service.id]: {
                            ...serviceDraftFor(service),
                            targetHint: e.target.value,
                          },
                        }))
                      }
                      placeholder="Contoh link target"
                      {...FIELDS.adminUpdateService.targetHint}
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        onChange={(e) =>
                          setServiceDrafts((d) => ({
                            ...d,
                            [service.id]: {
                              ...serviceDraftFor(service),
                              active: e.target.checked,
                            },
                          }))
                        }
                        className="h-5 w-5 accent-[#f72585]"
                      />
                      Aktif
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-ghost !px-4 !py-2 text-sm"
                      aria-label={`Simpan layanan ${service.name}`}
                      onClick={() => {
                        const price = Number(draft.pricePer1000) || 0;
                        const minQ = Number(draft.minQuantity) || 0;
                        const maxQ = Number(draft.maxQuantity) || 0;
                        if (draft.name.trim().length < 3) {
                          return ctx.toast("Nama layanan minimal 3 karakter.", "error");
                        }
                        if (price < 1000) {
                          return ctx.toast("Harga per 1.000 minimal Rp1.000.", "error");
                        }
                        if (minQ < 1 || maxQ < minQ) {
                          return ctx.toast(
                            "Jumlah maksimal harus lebih besar atau sama dengan jumlah minimal.",
                            "error",
                          );
                        }
                        if (maxQ > 10000) {
                          return ctx.toast(
                            "Jumlah maksimal paling tinggi 10.000 karena pemenuhan dilakukan manual oleh admin/pekerja.",
                            "error",
                          );
                        }
                        void ctx.run(() =>
                          api.adminUpdateService({
                            token: ctx.token,
                            serviceId: service.id,
                            name: draft.name.trim(),
                            description: draft.description.trim(),
                            pricePer1000: price,
                            minQuantity: minQ,
                            maxQuantity: maxQ,
                            targetHint: draft.targetHint.trim(),
                            active: draft.active,
                          }),
                        );
                      }}
                    >
                      Simpan Layanan
                    </button>
                    {confirmDeleteServiceId === service.id ? (
                      <>
                        <button
                          type="button"
                          className="btn-primary !px-4 !py-2 text-sm"
                          aria-label={`Konfirmasi hapus layanan ${service.name}`}
                          onClick={async () => {
                            const result = await ctx.run(() =>
                              api.adminDeleteService({
                                token: ctx.token,
                                serviceId: service.id,
                              }),
                            );
                            if (result.success) setConfirmDeleteServiceId(null);
                          }}
                        >
                          Ya, hapus layanan
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-4 !py-2 text-sm"
                          onClick={() => setConfirmDeleteServiceId(null)}
                        >
                          Kembali
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost !px-4 !py-2 text-sm"
                        aria-label={`Hapus layanan ${service.name}`}
                        onClick={() => setConfirmDeleteServiceId(service.id)}
                      >
                        <CircleX size={15} /> Hapus Layanan
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            Belum ada layanan. Tambahkan layanan pertama lewat formulir di bawah.
          </p>
        )}

        <form onSubmit={createService} className="mt-6 rounded-2xl border border-[var(--border)] p-4">
          <h3 className="font-display text-base font-bold">Tambah layanan baru</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="service-platform" className="mb-1.5 block text-sm font-bold">
                Platform
              </label>
              <select
                id="service-platform"
                aria-label="Platform layanan baru"
                className="input"
                value={newServicePlatform}
                onChange={(e) =>
                  setNewServicePlatform(e.target.value as typeof newServicePlatform)
                }
              >
                {PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="service-name" className="mb-1.5 block text-sm font-bold">
                Nama layanan
              </label>
              <input
                id="service-name"
                aria-label="Nama layanan baru"
                className="input"
                value={newServiceName}
                onChange={(e) => setNewServiceName(e.target.value)}
                placeholder="Contoh: Pengikut Instagram"
                {...FIELDS.adminCreateService.name}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="service-description" className="mb-1.5 block text-sm font-bold">
                Deskripsi
              </label>
              <input
                id="service-description"
                aria-label="Deskripsi layanan baru"
                className="input"
                value={newServiceDescription}
                onChange={(e) => setNewServiceDescription(e.target.value)}
                placeholder="Penjelasan singkat untuk pembeli"
                {...FIELDS.adminCreateService.description}
              />
            </div>
            <div>
              <label htmlFor="service-price" className="mb-1.5 block text-sm font-bold">
                Harga per 1.000 (Rp)
              </label>
              <input
                id="service-price"
                aria-label="Harga per 1.000 layanan baru"
                {...FIELDS.adminCreateService.pricePer1000}
                type="text"
                inputMode="numeric"
                className="input"
                value={newServicePrice}
                onChange={(e) => setNewServicePrice(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="Contoh: 50000"
              />
            </div>
            <div>
              <label htmlFor="service-hint" className="mb-1.5 block text-sm font-bold">
                Contoh link target
              </label>
              <input
                id="service-hint"
                aria-label="Contoh link target layanan baru"
                className="input"
                value={newServiceHint}
                onChange={(e) => setNewServiceHint(e.target.value)}
                placeholder="https://…"
                {...FIELDS.adminCreateService.targetHint}
              />
            </div>
            <div>
              <label htmlFor="service-min" className="mb-1.5 block text-sm font-bold">
                Jumlah minimal
              </label>
              <input
                id="service-min"
                aria-label="Jumlah minimal layanan baru"
                {...FIELDS.adminCreateService.minQuantity}
                type="text"
                inputMode="numeric"
                className="input"
                value={newServiceMin}
                onChange={(e) => setNewServiceMin(e.target.value.replace(/[^0-9]/g, ""))}
              />
            </div>
            <div>
              <label htmlFor="service-max" className="mb-1.5 block text-sm font-bold">
                Jumlah maksimal
              </label>
              <input
                id="service-max"
                aria-label="Jumlah maksimal layanan baru"
                {...FIELDS.adminCreateService.maxQuantity}
                type="text"
                inputMode="numeric"
                className="input"
                value={newServiceMax}
                onChange={(e) => setNewServiceMax(e.target.value.replace(/[^0-9]/g, ""))}
              />
            </div>
          </div>
          <button type="submit" disabled={busy} className="btn-primary mt-4">
            <Plus size={17} /> {busy ? "Menambah…" : "Tambah Layanan"}
          </button>
        </form>

        <form
          className="mt-6"
          onSubmit={async (e) => {
            e.preventDefault();
            await ctx.run(() =>
              api.adminUpdateTopupInstructions({
                token: ctx.token,
                topupInstructions: topupInstructionsInput.trim(),
              }),
            );
          }}
        >
          <label htmlFor="admin-topup-instructions" className="mb-1.5 block text-sm font-bold">
            Petunjuk pembayaran tambahan (opsional)
          </label>
          <textarea
            id="admin-topup-instructions"
            aria-label="Petunjuk pembayaran tambahan"
            className="input min-h-[90px]"
            value={topupInstructionsInput}
            onChange={(e) => setTopupInstructionsInput(e.target.value)}
            placeholder="Contoh: Transfer tepat sesuai total harga, lalu unggah foto/screenshot bukti pembayaran yang jelas."
            {...FIELDS.adminUpdateTopupInstructions.topupInstructions}
          />
          <p className="mt-2 text-sm text-[var(--dim)]">
            Ditampilkan di halaman Kampanye bersama detail Metode Pembayaran (nomor tujuan / gambar QRIS dari
            pengaturan Metode Pembayaran di Panel Admin). Kosongkan bila tidak ada petunjuk
            tambahan.
          </p>
          <button type="submit" className="btn-primary mt-4">
            Simpan Petunjuk Pembayaran
          </button>
        </form>
      </section>

      {admin.campaigns.length > 0 && (
        <section className="card mt-6 p-6">
          <SectionTitle title={`Kampanye lama (${admin.campaigns.length})`} />
          <p className="mb-4 text-sm text-[var(--dim)]">
            Kampanye dari sistem sebelumnya yang masih tercatat. Kampanye aktif bisa dibatalkan
            untuk refund bagian yang belum terpenuhi ke saldo pengiklan.
          </p>
          <ul className="flex flex-col gap-3">
            {admin.campaigns.map((c) => {
              const meta = platformMeta(c.platform);
              const pct = c.quantity > 0 ? Math.round((c.fulfilled / c.quantity) * 100) : 0;
              return (
                <li key={c.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{ background: meta.soft, color: meta.color }}
                    >
                      <PlatformIcon platform={c.platform} size={20} />
                    </span>
                    <div className="min-w-[200px] flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-display text-sm font-bold">
                        {c.serviceLabel} <CampaignStatusBadge status={c.status} />
                      </p>
                      <p className="break-all text-xs text-[var(--dim)]">
                        {c.userName} ({c.userEmail}) · {c.targetUrl}
                      </p>
                      <p className="text-xs text-[var(--dim)]">
                        {c.fulfilled}/{c.quantity} terpenuhi ({pct}%) · total {fmtRp(c.totalCost)} ·
                        refund {fmtRp(c.refundedAmount)} · {fmtDateTime(c.createdAt)}
                      </p>
                    </div>
                    {c.status === "active" && (
                      <button
                        type="button"
                        className="btn-ghost !px-4 !py-2 text-sm"
                        aria-label={`Batalkan kampanye ${c.serviceLabel} milik ${c.userName}`}
                        onClick={() =>
                          ctx.run(() => api.cancelCampaign({ token: ctx.token, campaignId: c.id }))
                        }
                      >
                        <CircleX size={15} /> Batalkan & refund
                      </button>
                    )}
                  </div>
                  <div className="mt-3">
                    <ProgressBar pct={pct} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <form onSubmit={createTask} className="card mt-6 p-6">
        <SectionTitle title="Tambah tugas baru" />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="admin-platform" className="mb-1.5 block text-sm font-bold">Platform</label>
            <select
              id="admin-platform"
              className="input"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as typeof platform)}
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="admin-title" className="mb-1.5 block text-sm font-bold">Judul tugas</label>
            <input id="admin-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Follow @akunmitra" {...FIELDS.adminCreateTask.title} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="admin-desc" className="mb-1.5 block text-sm font-bold">Deskripsi / instruksi detail</label>
            <textarea id="admin-desc" className="input min-h-[80px]" value={description} onChange={(e) => setDescription(e.target.value)} {...FIELDS.adminCreateTask.description} />
          </div>
          <div>
            <label htmlFor="admin-reward" className="mb-1.5 block text-sm font-bold">Reward (Rp)</label>
            <input id="admin-reward" {...FIELDS.adminCreateTask.reward} type="text" inputMode="numeric" className="input" value={reward} onChange={(e) => setReward(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
          <div>
            <label htmlFor="admin-est" className="mb-1.5 block text-sm font-bold">Estimasi (menit)</label>
            <input id="admin-est" {...FIELDS.adminCreateTask.estMinutes} type="text" inputMode="numeric" className="input" value={estMinutes} onChange={(e) => setEstMinutes(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
          <div>
            <label htmlFor="admin-url" className="mb-1.5 block text-sm font-bold">Tautan tugas</label>
            <input id="admin-url" className="input" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="https://…" {...FIELDS.adminCreateTask.targetUrl} />
          </div>
          <div>
            <label htmlFor="admin-proof" className="mb-1.5 block text-sm font-bold">Petunjuk bukti</label>
            <input id="admin-proof" className="input" value={proofHint} onChange={(e) => setProofHint(e.target.value)} placeholder="Contoh: Username Instagram kamu" {...FIELDS.adminCreateTask.proofHint} />
          </div>
          <div>
            <label htmlFor="admin-quota" className="mb-1.5 block text-sm font-bold">Kuota pekerja (opsional)</label>
            <input id="admin-quota" {...FIELDS.adminCreateTask.quota} type="text" inputMode="numeric" className="input" value={quota} onChange={(e) => setQuota(e.target.value.replace(/[^0-9]/g, ""))} placeholder="Kosong = tanpa batas" />
            <p className="mt-1.5 text-xs text-[var(--dim)]">
              Maksimal pekerja yang buktinya Pending + Approved. Contoh: 50. Bukti yang ditolak membebaskan satu slot.
            </p>
          </div>
        </div>
        <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
          <input type="checkbox" checked={popular} onChange={(e) => setPopular(e.target.checked)} className="h-5 w-5 accent-[#f72585]" />
          Tandai sebagai tugas populer
        </label>
        <p className="mt-3 text-sm text-[var(--dim)]">
          Tugas yang melanggar kebijakan platform (bot, spam, akun palsu, engagement berbayar) ditolak otomatis oleh server.
        </p>
        <button type="submit" disabled={busy} className="btn-primary mt-5">
          <Plus size={17} /> {busy ? "Menambah…" : "Tambah Tugas"}
        </button>
      </form>

      <section className="card mt-6 p-6">
        <SectionTitle title="Kelola tugas & reward" />
        <p className="mb-4 text-sm text-[var(--dim)]">
          Ubah judul, reward, dan tautan tujuan, lalu simpan. Reward baru berlaku untuk pengerjaan berikutnya; tugas yang sudah pernah dikerjakan tidak bisa dihapus, cukup nonaktifkan.
        </p>
        <ul className="flex flex-col gap-3">
          {admin.allTasks.map((task) => {
            const draft = draftFor(task);
            const meta = platformMeta(task.platform);
            return (
              <li key={task.id} className="rounded-2xl border border-[var(--border)] p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-xl"
                    style={{ background: meta.soft, color: meta.color }}
                  >
                    <PlatformIcon platform={task.platform} size={20} />
                  </span>
                  <div className="min-w-[180px] flex-1">
                    <p className="font-display text-sm font-bold">{task.title}</p>
                    <p className="text-xs text-[var(--dim)]">
                      {meta.label} · {fmtRp(task.reward)} · {task.active ? "Aktif" : "Nonaktif"}
                      {task.campaignId !== null
                        ? ` · tugas kampanye #${task.campaignId}${task.quotaLeft !== null ? ` · sisa kuota ${task.quotaLeft}` : ""} (kelola lewat kampanye)`
                        : task.orderId !== null
                          ? ` · tugas pesanan pengiklan${task.quotaLeft !== null ? ` · sisa kuota ${task.quotaLeft}` : ""} (kelola lewat pesanan)`
                          : task.quota > 0
                            ? ` · kuota ${task.quota} pekerja · sisa kuota ${task.quotaLeft ?? 0}`
                            : " · tanpa batas kuota"}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    aria-label={`Judul tugas ${task.title}`}
                    className="input min-w-[200px] flex-1 !py-2 text-sm"
                    value={draft.title}
                    onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), title: e.target.value } }))}
                    {...FIELDS.adminUpdateTask.title}
                  />
                  <input
                    aria-label={`Reward tugas ${task.title}`}
                    {...FIELDS.adminUpdateTask.reward}
                    type="text"
                    inputMode="numeric"
                    className="input !w-28 !py-2 text-sm"
                    value={draft.reward}
                    onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), reward: e.target.value.replace(/[^0-9]/g, "") } }))}
                  />
                  <input
                    aria-label={`Tautan tujuan ${task.title}`}
                    className="input min-w-[220px] flex-1 !py-2 text-sm"
                    value={draft.url}
                    onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), url: e.target.value } }))}
                    placeholder="https://tautan-tugas…"
                    {...FIELDS.adminUpdateTask.targetUrl}
                  />
                  <input
                    aria-label={`Kuota pekerja tugas ${task.title} (kosong = tanpa batas)`}
                    title="Kuota pekerja — kosong/0 = tanpa batas"
                    {...FIELDS.adminUpdateTask.quota}
                    type="text"
                    inputMode="numeric"
                    className="input !w-24 !py-2 text-sm"
                    value={draft.quota}
                    onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), quota: e.target.value.replace(/[^0-9]/g, "") } }))}
                    placeholder="Kuota"
                  />
                  <label className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={draft.active}
                      onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), active: e.target.checked } }))}
                      className="h-5 w-5 accent-[#f72585]"
                    />
                    Aktif
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold">
                    <input
                      type="checkbox"
                      checked={draft.popular}
                      onChange={(e) => setDrafts((d) => ({ ...d, [task.id]: { ...draftFor(task), popular: e.target.checked } }))}
                      className="h-5 w-5 accent-[#f72585]"
                    />
                    Populer
                  </label>
                  <button
                    type="button"
                    className="btn-ghost !px-4 !py-2 text-sm"
                    onClick={() => {
                      const rewardNum = Number(draft.reward) || 0;
                      if (draft.title.trim().length < 3) return ctx.toast("Judul tugas wajib diisi.", "error");
                      if (rewardNum < 50) return ctx.toast("Reward minimal Rp50.", "error");
                      void ctx.run(() =>
                        api.adminUpdateTask({
                          token: ctx.token,
                          taskId: task.id,
                          title: draft.title.trim(),
                          description: task.description,
                          reward: rewardNum,
                          estMinutes: task.estMinutes,
                          targetUrl: draft.url.trim(),
                          proofHint: task.proofHint,
                          active: draft.active,
                          popular: draft.popular,
                          quota: Number(draft.quota) || 0,
                        }),
                      );
                    }}
                  >
                    Simpan
                  </button>
                  <button
                    type="button"
                    className="btn-ghost !px-4 !py-2 text-sm"
                    aria-label={`Hapus tugas ${task.title}`}
                    onClick={() =>
                      ctx.run(() => api.adminDeleteTask({ token: ctx.token, taskId: task.id }))
                    }
                  >
                    <CircleX size={15} /> Hapus
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle title={`Kelola pengguna (${admin.users.length})`} />
        <label htmlFor="admin-user-search" className="sr-only">Cari pengguna</label>
        <input
          id="admin-user-search"
          aria-label="Cari pengguna"
          className="input mb-4"
          value={userSearch}
          onChange={(e) => setUserSearch(e.target.value)}
          placeholder="Cari nama atau email pengguna…"
        />
        {filteredUsers.length ? (
          <ul className="flex flex-col gap-3">
            {filteredUsers.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] p-4">
                <span className="grad flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-sm font-extrabold text-white">
                  {u.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-[200px] flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-display text-sm font-bold">
                    {u.name}
                    <span className="rounded-full bg-[var(--soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      {u.role === "admin" ? "Admin" : "Pengguna"}
                    </span>
                    <StatusBadge status={u.status} />
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        u.emailVerified
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {u.emailVerified ? "Email terverifikasi" : "Email belum terverifikasi"}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    {u.email} · saldo pekerja {fmtRp(u.balance)} · saldo pengiklan {fmtRp(u.advertiserBalance)} · total {fmtRp(u.totalEarned)} · {u.approvedTasks} tugas Approved · kode {u.referralCode}
                  </p>
                </div>
                {u.id !== ctx.user?.id && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={u.emailVerified ? "btn-ghost !px-3.5 !py-2 text-sm" : "btn-primary !px-3.5 !py-2 text-sm"}
                      aria-label={`${u.emailVerified ? "Cabut verifikasi email" : "Verifikasi email"} ${u.name}`}
                      onClick={() =>
                        ctx.run(() =>
                          api.adminManageUser({
                            token: ctx.token,
                            userId: u.id,
                            emailVerified: !u.emailVerified,
                          }),
                        )
                      }
                    >
                      <Mail size={15} /> {u.emailVerified ? "Cabut Verifikasi Email" : "Verifikasi Email"}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !px-3.5 !py-2 text-sm"
                      onClick={() =>
                        ctx.run(() =>
                          api.adminManageUser({
                            token: ctx.token,
                            userId: u.id,
                            role: u.role === "admin" ? "user" : "admin",
                          }),
                        )
                      }
                    >
                      {u.role === "admin" ? "Jadikan Pengguna" : "Jadikan Admin"}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !px-3.5 !py-2 text-sm"
                      onClick={() =>
                        ctx.run(() =>
                          api.adminManageUser({
                            token: ctx.token,
                            userId: u.id,
                            status: u.status === "suspended" ? "active" : "suspended",
                          }),
                        )
                      }
                    >
                      {u.status === "suspended" ? "Aktifkan" : "Nonaktifkan"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">Tidak ada pengguna yang cocok.</p>
        )}
      </section>

      <section className="card mt-6 p-6">
        <SectionTitle
          title="Periksa transaksi"
          action={
            <label className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
              Jenis
              <select
                aria-label="Filter jenis transaksi"
                value={txFilter}
                onChange={(e) => setTxFilter(e.target.value)}
                className="input !w-auto !py-2 text-sm"
              >
                <option value="all">Semua</option>
                <option value="reward">Reward tugas</option>
                <option value="withdraw">Withdraw</option>
                <option value="referral">Referral</option>
                <option value="refund">Refund</option>
              </select>
            </label>
          }
        />
        {filteredTx.length ? (
          <ul className="divide-y divide-[var(--border)]">
            {filteredTx.slice(0, 30).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-[200px] flex-1">
                  <p className="text-sm font-semibold">{t.description}</p>
                  <p className="text-xs text-[var(--dim)]">
                    {t.userName} ({t.userEmail}) · {fmtDateTime(t.createdAt)}
                  </p>
                </div>
                <span className={`font-display text-sm font-extrabold ${t.amount >= 0 ? "text-emerald-500" : "text-rose-500"}`}>
                  {t.amount >= 0 ? "+" : "−"}
                  {fmtRp(t.amount)}
                </span>
                <StatusBadge status={t.status} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--dim)]">Belum ada transaksi pada filter ini.</p>
        )}
      </section>

      <section className="card mt-6 p-6" aria-label="Tiket dukungan pengguna">
        <SectionTitle
          title={`Tiket Dukungan (${admin.tickets.length})`}
          action={
            <span className="text-sm font-semibold text-[var(--dim)]">
              {admin.tickets.filter((ticket) => ticket.status === "open").length} menunggu balasan
            </span>
          }
        />
        {selectedAdminTicket ? (
          <TicketConversation
            key={selectedAdminTicket.id}
            ctx={ctx}
            ticket={selectedAdminTicket}
            adminView
            embedded
            onBack={() => setSelectedAdminTicketId(null)}
          />
        ) : (
          <>
            <div className="flex flex-col gap-3">
              <div className="relative">
                <Search
                  size={17}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]"
                />
                <input
                  aria-label="Cari tiket dukungan"
                  className="input !rounded-full !pl-10"
                  value={adminTicketSearch}
                  onChange={(e) => setAdminTicketSearch(e.target.value)}
                  placeholder="Cari judul, nama, email, atau kategori tiket…"
                />
              </div>
              <div className="flex flex-wrap gap-2" aria-label="Filter status tiket admin">
                {[
                  { id: "all", label: "Semua" },
                  { id: "open", label: "Terbuka" },
                  { id: "answered", label: "Dijawab" },
                  { id: "closed", label: "Ditutup" },
                ].map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    aria-pressed={adminTicketFilter === filter.id}
                    onClick={() => setAdminTicketFilter(filter.id)}
                    className={`chip ${adminTicketFilter === filter.id ? "chip-active" : ""}`}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            </div>
            {filteredAdminTickets.length ? (
              <ul className="mt-5 flex flex-col gap-3">
                {filteredAdminTickets.map((ticket) => {
                  const lastMessage = ticket.messages[ticket.messages.length - 1];
                  return (
                    <li key={ticket.id}>
                      <button
                        type="button"
                        aria-label={`Buka tiket ${ticket.subject} dari ${ticket.name}`}
                        onClick={() => setSelectedAdminTicketId(ticket.id)}
                        className="flex w-full items-start gap-3 rounded-2xl border border-[var(--border)] p-4 text-left transition hover:border-[var(--accent)] hover:bg-[var(--soft)]"
                      >
                        <span className="grad flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white">
                          <MessageCircle size={20} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-display font-bold">{ticket.subject}</span>
                          <span className="mt-0.5 line-clamp-2 block text-sm text-[var(--dim)]">
                            {lastMessage?.senderRole === "admin" ? "Dukungan: " : ""}
                            {lastMessage?.body ?? ticket.message}
                          </span>
                          <span className="mt-1 block text-xs text-[var(--dim)]">
                            {ticket.name} ({ticket.email}) · {ticketCategoryLabel(ticket.category)} ·{" "}
                            {fmtDateTime(ticket.updatedAt)}
                            {ticket.userId === null ? " · Tamu" : ""}
                          </span>
                        </span>
                        <StatusBadge status={ticket.status} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-5 text-sm text-[var(--dim)]">
                {admin.tickets.length
                  ? "Tidak ada tiket yang cocok dengan filter atau pencarian ini."
                  : "Belum ada tiket dukungan dari pengguna."}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function TaskModal({ ctx, task, onClose }: { ctx: Ctx; task: Task; onClose: () => void }) {
  const meta = platformMeta(task.platform);
  const completion = completionFor(ctx.state, task.id);
  const linked = activeLinkedAccount(ctx.state, task.platform);
  const latestLink = latestLinkedAccount(ctx.state, task.platform);
  const needsLink = task.platform !== "website" && !linked;
  const quotaFull = task.quotaLeft !== null && task.quotaLeft <= 0;
  const [proof, setProof] = useState(linked ? `@${linked.username}` : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    const result = await ctx.run(() => api.startTask({ token: ctx.token, taskId: task.id }));
    setBusy(false);
    if (!result.success) setError(result.message);
  }

  async function submitProof(e: FormEvent) {
    e.preventDefault();
    if (!completion) return;
    if (proof.trim().length < 3) return setError("Bukti minimal 3 karakter.");
    setBusy(true);
    setError("");
    const result = await ctx.run(() =>
      api.submitTask({ token: ctx.token, completionId: completion.id, proof: proof.trim() }),
    );
    setBusy(false);
    if (result.success) {
      onClose();
      ctx.go("my-tasks");
    } else {
      setError(result.message);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={task.title}
      onClick={onClose}
    >
      <div
        className="card fade-up max-h-[92vh] w-full max-w-lg overflow-y-auto !rounded-b-none p-6 pb-safe sm:!rounded-[20px] sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <span
            className="flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{ background: meta.soft, color: meta.color }}
          >
            <PlatformIcon platform={task.platform} size={28} />
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail tugas"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)] hover:text-[var(--accent)]"
          >
            <X size={17} />
          </button>
        </div>
        <p className="mt-4 text-xs font-bold uppercase tracking-wide" style={{ color: meta.color }}>
          {meta.label}
        </p>
        <h2 className="mt-1 font-display text-2xl font-extrabold leading-snug">{task.title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{task.description}</p>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-[var(--soft)] p-4 text-center">
            <p className="text-xs font-bold text-[var(--dim)]">Reward</p>
            <p className="font-display text-xl font-extrabold text-[var(--accent)]">{fmtRp(task.reward)}</p>
          </div>
          <div className="rounded-2xl bg-[var(--soft)] p-4 text-center">
            <p className="text-xs font-bold text-[var(--dim)]">Estimasi waktu</p>
            <p className="font-display text-xl font-extrabold">±{task.estMinutes} menit</p>
          </div>
        </div>
        {task.quotaLeft !== null && (
          <p
            className={`mt-3 rounded-xl px-4 py-3 text-center text-sm font-bold ${
              quotaFull
                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                : "bg-[var(--soft)] text-[var(--accent)]"
            }`}
          >
            {quotaFull
              ? "Kuota tugas ini sudah penuh."
              : `Sisa kuota: ${task.quotaLeft} pekerja${task.quota > 0 ? ` dari ${task.quota}` : ""}`}
          </p>
        )}

        <ol className="mt-5 flex flex-col gap-2.5 text-sm">
          {[
            task.targetUrl
              ? "Buka tautan tugas di bawah ini."
              : "Tautan tujuan akan diberikan admin — kerjakan sesuai instruksi di atas.",
            linked
              ? `Selesaikan aksinya dengan akun ${meta.label} tertaut kamu (@${linked.username}) dan pertahankan minimal 7 hari.`
              : "Selesaikan aksinya (follow / like / subscribe / join) dan pertahankan minimal 7 hari.",
            linked
              ? `Kirim bukti yang mencantumkan username akun tertaut kamu (@${linked.username}). Reward masuk setelah admin menyetujui (Approved).`
              : `Kirim bukti: ${task.proofHint || "username akun kamu"}. Reward masuk setelah admin menyetujui (Approved).`,
            "Kerjakan secara wajar dengan akun aslimu — tanpa bot, spam, atau akun palsu, sesuai kebijakan platform.",
          ].map((step, i) => (
            <li key={step} className="flex gap-3">
              <span className="grad flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white">
                {i + 1}
              </span>
              <span className="text-[var(--dim)]">{step}</span>
            </li>
          ))}
        </ol>

        {task.targetUrl && (
          <a
            href={task.targetUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-ghost mt-5 w-full"
          >
            <ExternalLink size={16} /> Buka Tautan Tugas
          </a>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="mt-6">
          {needsLink &&
          (!completion ||
            completion.status === "rejected" ||
            completion.status === "in_progress") ? (
            <div>
              <p className="rounded-2xl bg-amber-500/10 px-4 py-3.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
                {latestLink?.status === "pending"
                  ? `Akun ${meta.label} kamu (@${latestLink.username}) masih Menunggu Verifikasi admin. Tugas ini bisa dimulai setelah penautan akun Disetujui.`
                  : latestLink?.status === "rejected"
                    ? `Penautan akun ${meta.label} kamu ditolak admin. Tautkan ulang dengan screenshot profil yang benar, lalu tunggu persetujuan admin.`
                    : `Kamu wajib menautkan akun ${meta.label} kamu dulu (username + screenshot profil) dan menunggu persetujuan admin sebelum memulai tugas ini.`}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  ctx.go("linked-accounts");
                }}
                className="btn-primary mt-3 w-full !py-3.5 text-base"
              >
                <Link2 size={17} /> Ke Akun Tertaut
              </button>
            </div>
          ) : !completion || completion.status === "rejected" ? (
            quotaFull ? (
              <p className="flex items-center justify-center gap-2 rounded-2xl bg-rose-500/10 px-4 py-3.5 text-sm font-bold text-rose-600 dark:text-rose-400">
                <Users size={16} /> Kuota Penuh — tugas ini tidak bisa dimulai lagi
              </p>
            ) : (
              <button type="button" onClick={start} disabled={busy} className="btn-primary w-full !py-3.5 text-base">
                {busy ? "Memulai…" : completion?.status === "rejected" ? "Kerjakan Ulang Tugas" : "Mulai Tugas"}
              </button>
            )
          ) : completion.status === "in_progress" ? (
            <form onSubmit={submitProof}>
              {linked && (
                <p className="mb-3 rounded-xl bg-[var(--soft)] px-4 py-3 text-sm font-semibold">
                  Akun {meta.label} tertaut:{" "}
                  <strong>@{linked.username}</strong>{" "}
                  <LinkedStatusBadge status="approved" />
                  <span className="mt-1 block font-normal text-[var(--dim)]">
                    Kerjakan tugas dengan akun ini dan cantumkan username-nya
                    pada bukti.
                  </span>
                </p>
              )}
              <label htmlFor="task-proof" className="mb-1.5 block text-sm font-bold">
                Bukti pengerjaan
              </label>
              <input
                id="task-proof"
                className="input"
                value={proof}
                onChange={(e) => setProof(e.target.value)}
                placeholder={
                  linked
                    ? `@${linked.username}`
                    : task.proofHint || "Username akun kamu"
                }
                {...FIELDS.submitTask.proof}
              />
              <button type="submit" disabled={busy} className="btn-primary mt-3 w-full !py-3.5 text-base">
                {busy ? "Mengirim…" : "Kirim Bukti"}
              </button>
            </form>
          ) : completion.status === "submitted" ? (
            <p className="flex items-center justify-center gap-2 rounded-2xl bg-violet-500/10 px-4 py-3.5 text-sm font-bold text-violet-600 dark:text-violet-400">
              <Clock size={16} /> Pending — bukti sedang ditinjau admin
            </p>
          ) : (
            <p className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500/10 px-4 py-3.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
              <BadgeCheck size={16} /> Approved — reward sudah masuk saldo
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function ModeSwitch({ ctx, page }: { ctx: Ctx; page: Page }) {
  const advertiser = page === "campaigns";
  const base =
    "flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold transition";
  return (
    <div
      className="flex gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1"
      role="group"
      aria-label="Beralih sisi Pekerja atau Pengiklan"
    >
      <button
        type="button"
        aria-pressed={!advertiser}
        onClick={() => ctx.go("dashboard")}
        className={`${base} ${!advertiser ? "grad text-white shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
      >
        <ListTodo size={16} /> Pekerja
      </button>
      <button
        type="button"
        aria-pressed={advertiser}
        onClick={() => ctx.go("campaigns")}
        className={`${base} ${advertiser ? "grad text-white shadow" : "text-[var(--dim)] hover:text-[var(--text)]"}`}
      >
        <Megaphone size={16} /> Pengiklan
      </button>
    </div>
  );
}

const NAV_ITEMS: Array<{ page: Page; label: string; icon: ReactNode }> = [
  { page: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={19} /> },
  { page: "tasks", label: "Daftar Tugas", icon: <ListTodo size={19} /> },
  { page: "my-tasks", label: "Tugas Saya", icon: <ClipboardCheck size={19} /> },
  { page: "linked-accounts", label: "Akun Tertaut", icon: <Link2 size={19} /> },
  { page: "wallet", label: "Wallet", icon: <Wallet size={19} /> },
  { page: "withdraw", label: "Withdraw", icon: <ArrowDownToLine size={19} /> },
  { page: "referral", label: "Referral", icon: <Users size={19} /> },
  { page: "transactions", label: "Riwayat Transaksi", icon: <ReceiptText size={19} /> },
  { page: "campaigns", label: "Kampanye", icon: <Megaphone size={19} /> },
  { page: "profile", label: "Profil", icon: <User size={19} /> },
  { page: "support", label: "Dukungan", icon: <LifeBuoy size={19} /> },
  { page: "guide", label: "Panduan", icon: <BookOpen size={19} /> },
  { page: "faq", label: "Tanya Jawab (FAQ)", icon: <CircleQuestionMark size={19} /> },
  { page: "terms", label: "Aturan", icon: <ShieldCheck size={19} /> },
];

const MOBILE_NAV: Array<{ page: Page; label: string; icon: ReactNode }> = [
  { page: "dashboard", label: "Beranda", icon: <LayoutDashboard size={21} /> },
  { page: "tasks", label: "Tugas", icon: <ListTodo size={21} /> },
  { page: "my-tasks", label: "Tugas Saya", icon: <ClipboardCheck size={21} /> },
  { page: "wallet", label: "Wallet", icon: <Wallet size={21} /> },
  { page: "profile", label: "Profil", icon: <User size={21} /> },
];

export function App() {
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("socialboost-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {
      /* ignore */
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [token, setToken] = useState<string>(() => {
    try {
      return localStorage.getItem("socialboost-token") ?? "";
    } catch {
      return "";
    }
  });
  const [inviteRef] = useState<string>(() => incomingReferralCode());
  const [verifyToken] = useState<string>(() => incomingVerifyToken());
  // Arriving through a referral link goes straight to registration with the
  // inviter's code prefilled.
  const [page, setPage] = useState<Page>(() =>
    token ? "dashboard" : inviteRef ? "register" : "landing",
  );
  const [search, setSearch] = useState("");
  const [supportSubject, setSupportSubject] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const toastId = useRef(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("socialboost-theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const stateQuery = useQuery({
    queryKey: ["socialboost-state", token],
    queryFn: () => api.getState({ token }),
    // Keep in-website notifications/badges fresh while signed in, so new
    // task proofs, withdrawals, orders, top-ups, and tickets surface
    // without a manual reload.
    refetchInterval: token ? 20000 : false,
  });
  const state = stateQuery.data;
  const user = state?.user ?? null;

  // Arriving from the Brevo verification email (?verify=TOKEN): verify
  // once, show the result, strip the token from the URL, and send the
  // visitor to login (or refresh state when already signed in).
  const verifyHandled = useRef(false);
  useEffect(() => {
    if (!verifyToken || verifyHandled.current) return;
    verifyHandled.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("verify");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore */
    }
    void (async () => {
      try {
        const result = await api.verifyEmail({ token: verifyToken });
        toast(result.message, result.success ? "success" : "error");
        if (result.success && !token) setPage("login");
        await queryClient.invalidateQueries({
          queryKey: ["socialboost-state"],
        });
      } catch {
        toast("Verifikasi email gagal. Coba lagi sebentar.", "error");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verifyToken]);

  // Invalid/expired token: clear it and fall back to landing.
  useEffect(() => {
    if (state && token && !state.user) {
      setToken("");
      try {
        localStorage.removeItem("socialboost-token");
      } catch {
        /* ignore */
      }
      setPage((p) => (p === "login" || p === "register" ? p : "landing"));
    }
  }, [state, token]);

  function toast(message: string, kind: "success" | "error" = "success") {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  }

  function go(next: Page) {
    setPage(next);
    setShowNotifications(false);
    window.scrollTo({ top: 0 });
  }

  async function run(fn: () => Promise<{ success: boolean; message: string }>) {
    try {
      const result = await fn();
      toast(result.message, result.success ? "success" : "error");
      await queryClient.invalidateQueries({ queryKey: ["socialboost-state"] });
      return result;
    } catch {
      const message = "Terjadi gangguan. Coba lagi sebentar.";
      toast(message, "error");
      return { success: false, message };
    }
  }

  function handleAuthed(newToken: string) {
    setToken(newToken);
    try {
      localStorage.setItem("socialboost-token", newToken);
      localStorage.removeItem("socialboost-ref");
    } catch {
      /* ignore */
    }
    setPage("dashboard");
    window.scrollTo({ top: 0 });
  }

  async function handleLogout() {
    const current = token;
    setToken("");
    try {
      localStorage.removeItem("socialboost-token");
    } catch {
      /* ignore */
    }
    setPage("landing");
    if (current) {
      try {
        await api.logout({ token: current });
      } catch {
        /* ignore */
      }
    }
    toast("Kamu sudah keluar. Sampai jumpa!");
    await queryClient.invalidateQueries({ queryKey: ["socialboost-state"] });
  }

  const ctx: Ctx | null = state
    ? {
        state,
        user,
        token,
        go,
        toast,
        run,
        openTask: (task) => setActiveTask(task),
        search,
        setSearch,
      }
    : null;

  const toastStack = (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-8">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`toast-in pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl px-5 py-3.5 text-sm font-bold text-white shadow-2xl ${
            t.kind === "success" ? "grad" : "bg-rose-600"
          }`}
        >
          {t.kind === "success" ? <CircleCheck size={17} /> : <CircleX size={17} />}
          {t.message}
        </div>
      ))}
    </div>
  );

  if (!ctx) {
    return (
      <div className="mx-auto min-h-screen max-w-7xl px-4 py-10 pt-safe sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grad flex h-11 w-11 items-center justify-center rounded-2xl text-white">
            <Zap size={22} fill="currentColor" className="pulse-dot" />
          </span>
          <p className="font-display text-xl font-extrabold">
            Social<span className="grad-text">Boost</span>
          </p>
        </div>
        {stateQuery.isError ? (
          <div className="card mt-10 flex flex-col items-center gap-3 p-10 text-center">
            <p className="font-display text-lg font-bold">Gagal memuat SocialBoost</p>
            <p className="text-sm text-[var(--dim)]">Periksa koneksimu lalu coba lagi.</p>
            <button type="button" onClick={() => stateQuery.refetch()} className="btn-primary mt-2">
              Coba Lagi
            </button>
          </div>
        ) : (
          <div className="mt-10 flex flex-col gap-4" aria-label="Memuat SocialBoost">
            <div className="skeleton h-44 w-full !rounded-[28px]" />
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="skeleton h-28" />
              <div className="skeleton h-28" />
              <div className="skeleton h-28" />
              <div className="skeleton h-28" />
            </div>
            <div className="skeleton h-56 w-full" />
          </div>
        )}
        {toastStack}
      </div>
    );
  }

  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  // Public pages (also reachable while signed out).
  if (!user) {
    return (
      <>
        {page === "login" || page === "register" ? (
          <AuthPage
            ctx={ctx}
            mode={page}
            onAuthed={handleAuthed}
            theme={theme}
            onToggleTheme={toggleTheme}
            initialReferral={inviteRef}
            onForgotPassword={() => {
              setSupportSubject("Permintaan reset kata sandi");
              go("support");
            }}
          />
        ) : page === "tasks" ? (
          <PublicShell ctx={ctx} theme={theme} onToggleTheme={toggleTheme}>
            <TasksPage ctx={ctx} />
          </PublicShell>
        ) : page === "guide" ? (
          <PublicShell ctx={ctx} theme={theme} onToggleTheme={toggleTheme}>
            <GuidePage ctx={ctx} />
          </PublicShell>
        ) : page === "faq" ? (
          <PublicShell ctx={ctx} theme={theme} onToggleTheme={toggleTheme}>
            <FaqPage ctx={ctx} />
          </PublicShell>
        ) : page === "support" ? (
          <PublicShell ctx={ctx} theme={theme} onToggleTheme={toggleTheme}>
            <SupportPage key={supportSubject} ctx={ctx} initialSubject={supportSubject} />
          </PublicShell>
        ) : page === "terms" || page === "privacy" ? (
          <PublicShell ctx={ctx} theme={theme} onToggleTheme={toggleTheme}>
            <LegalPage ctx={ctx} kind={page} />
          </PublicShell>
        ) : (
          <LandingPage ctx={ctx} theme={theme} onToggleTheme={toggleTheme} />
        )}
        {toastStack}
      </>
    );
  }

  const unread = ctx.state.notifications.filter((n) => !n.isRead).length;
  const navItems =
    user.role === "admin"
      ? [...NAV_ITEMS, { page: "admin" as Page, label: "Panel Admin", icon: <ShieldCheck size={19} /> }]
      : NAV_ITEMS;

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] px-4 py-6 lg:flex">
        <div className="px-2">
          <Logo onClick={() => go("dashboard")} />
        </div>
        <div className="mt-5">
          <ModeSwitch ctx={ctx} page={page} />
        </div>
        <nav className="mt-5 flex flex-1 flex-col gap-1 overflow-y-auto" aria-label="Navigasi utama">
          {navItems.map((item) => (
            <button
              key={item.page}
              type="button"
              onClick={() => go(item.page)}
              aria-current={page === item.page ? "page" : undefined}
              className={`nav-item ${page === item.page ? "nav-item-active" : ""}`}
            >
              {item.icon}
              {item.label}
              {item.page === "admin" && (
                <CountBadge count={ctx.state.admin?.alerts.total ?? 0} />
              )}
            </button>
          ))}
        </nav>
        <div className="mt-4 rounded-2xl bg-[var(--soft)] p-4">
          <p className="text-xs font-bold text-[var(--dim)]">Saldo pekerja</p>
          <p className="font-display text-xl font-extrabold text-[var(--accent)]">{fmtRp(user.balance)}</p>
          <button
            type="button"
            onClick={() => go("campaigns")}
            className="mt-1 text-xs font-bold text-[var(--dim)] hover:text-[var(--accent)]"
          >
            Saldo pengiklan: {fmtRp(user.advertiserBalance)} →
          </button>
          <button type="button" onClick={() => go("withdraw")} className="btn-primary mt-3 w-full !py-2 text-sm">
            Tarik Saldo
          </button>
        </div>
        <button type="button" onClick={handleLogout} className="nav-item mt-3 hover:!bg-rose-500/10 hover:!text-rose-500">
          <LogOut size={19} /> Keluar
        </button>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Header */}
        <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/85 pt-safe backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:px-6">
            <span className="lg:hidden">
              <Logo onClick={() => go("dashboard")} />
            </span>
            <div className="relative hidden flex-1 sm:block">
              <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
              <input
                aria-label="Cari tugas"
                className="input !rounded-full !pl-10"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (page !== "tasks") setPage("tasks");
                }}
                placeholder="Cari tugas, platform, atau reward…"
              />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                aria-label="Cari tugas"
                onClick={() => go("tasks")}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] sm:hidden"
              >
                <Search size={18} />
              </button>
              <div className="relative">
                <button
                  type="button"
                  aria-label={`Notifikasi${unread ? `, ${unread} belum dibaca` : ""}`}
                  aria-expanded={showNotifications}
                  onClick={() => setShowNotifications((v) => !v)}
                  className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Bell size={18} />
                  {unread > 0 && (
                    <span className="grad absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-extrabold text-white">
                      {unread}
                    </span>
                  )}
                </button>
                {showNotifications && (
                  <div className="card fade-up absolute right-0 top-12 z-40 w-[min(340px,86vw)] p-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display font-extrabold">Notifikasi</h2>
                      {unread > 0 && (
                        <button
                          type="button"
                          className="text-xs font-bold text-[var(--accent)]"
                          onClick={() => run(() => api.markNotificationsRead({ token }))}
                        >
                          Tandai dibaca
                        </button>
                      )}
                    </div>
                    {ctx.state.notifications.length ? (
                      <ul className="mt-3 flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
                        {ctx.state.notifications.slice(0, 10).map((n) => (
                          <li key={n.id} className="flex gap-2.5 rounded-xl px-2 py-2 hover:bg-[var(--soft)]">
                            <span
                              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? "bg-[var(--border)]" : "grad"}`}
                              aria-hidden
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-bold">{n.title}</p>
                              <p className="text-sm text-[var(--dim)]">{n.body}</p>
                              <p className="text-xs text-[var(--dim)]">{fmtDateTime(n.createdAt)}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 text-sm text-[var(--dim)]">Belum ada notifikasi.</p>
                    )}
                  </div>
                )}
              </div>
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <button
                type="button"
                onClick={() => go("profile")}
                aria-label={`Profil ${user.name}`}
                className="grad flex h-10 w-10 items-center justify-center rounded-full font-display text-sm font-extrabold text-white"
              >
                {user.name.slice(0, 1).toUpperCase()}
              </button>
            </div>
          </div>
          {/* Mobile search row */}
          {page === "tasks" && (
            <div className="px-4 pb-3 sm:hidden">
              <div className="relative">
                <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                <input
                  aria-label="Cari tugas"
                  className="input !rounded-full !pl-10"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari tugas…"
                />
              </div>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-7xl px-4 pb-16 pt-6 sm:px-6">
          <div className="mb-5 lg:hidden">
            <ModeSwitch ctx={ctx} page={page} />
          </div>
          {page === "dashboard" || page === "landing" || page === "login" || page === "register" ? (
            <DashboardPage ctx={ctx} />
          ) : page === "tasks" ? (
            <TasksPage ctx={ctx} />
          ) : page === "my-tasks" ? (
            <MyTasksPage ctx={ctx} />
          ) : page === "linked-accounts" ? (
            <LinkedAccountsPage ctx={ctx} />
          ) : page === "wallet" ? (
            <WalletPage ctx={ctx} />
          ) : page === "withdraw" ? (
            <WithdrawPage ctx={ctx} />
          ) : page === "referral" ? (
            <ReferralPage ctx={ctx} />
          ) : page === "transactions" ? (
            <TransactionsPage ctx={ctx} />
          ) : page === "campaigns" ? (
            <CampaignsPage ctx={ctx} />
          ) : page === "profile" ? (
            <ProfilePage ctx={ctx} onLogout={handleLogout} />
          ) : page === "guide" ? (
            <GuidePage ctx={ctx} />
          ) : page === "faq" ? (
            <FaqPage ctx={ctx} />
          ) : page === "support" ? (
            <SupportPage ctx={ctx} />
          ) : page === "terms" || page === "privacy" ? (
            <LegalPage ctx={ctx} kind={page} />
          ) : page === "admin" ? (
            <AdminPage ctx={ctx} />
          ) : (
            <DashboardPage ctx={ctx} />
          )}
        </main>
        <div className="pb-24 lg:pb-0">
          <SiteFooter ctx={ctx} />
        </div>
      </div>

      {/* Mobile bottom nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur lg:hidden"
        aria-label="Navigasi bawah"
      >
        <div className="grid grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const active = page === item.page;
            return (
              <button
                key={item.page}
                type="button"
                onClick={() => go(item.page)}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-bold transition ${
                  active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
              >
                <span className={`rounded-full px-3.5 py-1 ${active ? "bg-[var(--soft)]" : ""}`}>{item.icon}</span>
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>

      {activeTask && <TaskModal ctx={ctx} task={activeTask} onClose={() => setActiveTask(null)} />}
      {toastStack}
    </div>
  );
}

function PublicShell({
  ctx,
  theme,
  onToggleTheme,
  children,
}: {
  ctx: Ctx;
  theme: string;
  onToggleTheme: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/85 pt-safe backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-6">
          <Logo onClick={() => ctx.go("landing")} />
          <nav className="hidden items-center gap-6 text-sm font-semibold text-[var(--dim)] md:flex" aria-label="Navigasi utama">
            <button type="button" onClick={() => ctx.go("tasks")} className="hover:text-[var(--accent)]">Tugas</button>
            <button type="button" onClick={() => ctx.go("faq")} className="hover:text-[var(--accent)]">FAQ</button>
            <button type="button" onClick={() => ctx.go("support")} className="hover:text-[var(--accent)]">Dukungan</button>
          </nav>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={() => ctx.go("login")}
              className="btn-ghost whitespace-nowrap !px-2.5 !py-2 text-sm sm:!px-5"
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={() => ctx.go("register")}
              className="btn-primary whitespace-nowrap !px-3 !py-2 text-sm sm:!px-5"
            >
              Daftar Gratis
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-8 sm:px-6">{children}</main>
      <SiteFooter ctx={ctx} />
    </div>
  );
}
