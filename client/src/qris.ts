// QRIS dynamic-amount support (EMVCo merchant-presented QR).
//
// Adi's static QRIS makes buyers type the amount themselves, which risks
// over/underpayment. Here the static payload is converted in the browser:
// point-of-initiation (tag 01) 11 -> 12, transaction amount (tag 54) set
// to the exact integer-rupiah total, CRC (tag 63) recomputed. Scanning
// the resulting QR pre-fills the amount in the buyer's payment app.
// Settlement still goes to the same merchant account; this only changes
// what the QR code contains, it is not a payment gateway.
import qrcode from "./qrcode-generator";

// Static payload decoded from the bundled QRIS image
// (client/src/assets/qris-ultramanshop.png, merchant ULTRAMANSHOP).
// It is the public content printed on that QR code. Admin can override
// it in Panel Admin -> Metode Pembayaran (stored in the QRIS method's
// accountNumber field); if admin replaces the QRIS image they must also
// paste the new image's payload there, otherwise buyers keep paying the
// merchant encoded here.
export const DEFAULT_QRIS_PAYLOAD =
  "00020101021126610014COM.GO-JEK.WWW01189360091430458287230210G0458287230303UMI51440014ID.CO.QRIS.WWW0215ID10254592697550303UMI5204594553033605802ID5912UltramanShop6010PANDEGLANG61054227362070703A016304111B";

export interface QrisTlv {
  tag: string;
  value: string;
}

// Strict EMVCo TLV parse: every field is tag(2) + length(2) + value.
// Returns null on any malformed/truncated field.
export function parseQrisTlv(payload: string): QrisTlv[] | null {
  const fields: QrisTlv[] = [];
  let i = 0;
  while (i < payload.length) {
    if (i + 4 > payload.length) return null;
    const tag = payload.slice(i, i + 2);
    const lengthText = payload.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) return null;
    const length = Number(lengthText);
    const value = payload.slice(i + 4, i + 4 + length);
    if (value.length !== length) return null;
    fields.push({ tag, value });
    i += 4 + length;
  }
  return fields.length ? fields : null;
}

// CRC16-CCITT (poly 0x1021, init 0xFFFF) as used by EMVCo tag 63.
export function qrisCrc16(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// A payload is usable for dynamic amounts only if it parses cleanly, is
// an EMVCo/QRIS merchant payload (format 01, initiation 11/12, currency
// 360 = IDR, merchant account info + merchant name present) and its CRC
// verifies. Anything else falls back to the static QR image.
export function isValidQrisPayload(payload: string): boolean {
  const clean = payload.trim();
  if (clean.length < 50 || clean.length > 600) return false;
  const fields = parseQrisTlv(clean);
  if (!fields) return false;
  const byTag = new Map(fields.map((f) => [f.tag, f.value]));
  if (byTag.get("00") !== "01") return false;
  const initiation = byTag.get("01");
  if (initiation !== "11" && initiation !== "12") return false;
  if (byTag.get("53") !== "360") return false;
  if (!byTag.get("59")) return false;
  const hasMerchantAccount = fields.some((f) => {
    const n = Number(f.tag);
    return n >= 26 && n <= 51;
  });
  if (!hasMerchantAccount) return false;
  const crcField = fields[fields.length - 1];
  if (!crcField || crcField.tag !== "63" || crcField.value.length !== 4) return false;
  return qrisCrc16(clean.slice(0, -4)) === crcField.value.toUpperCase();
}

// Converts a static (or already dynamic) QRIS payload to a dynamic one
// carrying the exact amount. Tag 54 is integer rupiah with no decimals;
// tip tags 55/56/57 are dropped so the amount cannot be altered by a
// tip prompt. Returns null for an invalid payload or amount.
export function dynamicQrisPayload(payload: string, amount: number): string | null {
  const clean = payload.trim();
  if (!Number.isInteger(amount) || amount <= 0 || amount > 999_999_999_999) return null;
  if (!isValidQrisPayload(clean)) return null;
  const fields = parseQrisTlv(clean);
  if (!fields) return null;
  const amountText = String(amount);
  const kept = fields.filter(
    (f) => !["54", "55", "56", "57", "63"].includes(f.tag),
  );
  const out: QrisTlv[] = [];
  let amountInserted = false;
  for (const field of kept) {
    if (!amountInserted && Number(field.tag) > 54) {
      out.push({ tag: "54", value: amountText });
      amountInserted = true;
    }
    out.push(
      field.tag === "01" ? { tag: "01", value: "12" } : field,
    );
  }
  if (!amountInserted) out.push({ tag: "54", value: amountText });
  const body =
    out
      .map((f) => `${f.tag}${String(f.value.length).padStart(2, "0")}${f.value}`)
      .join("") + "6304";
  return body + qrisCrc16(body);
}

export interface QrisQrSvg {
  // viewBox size in modules, including the 4-module quiet zone.
  size: number;
  // SVG path data covering every dark module.
  path: string;
}

// Renders a payload as crisp SVG module geometry (error correction M,
// 4-module quiet zone) so the QR stays sharp at any display size.
export function qrisQrSvg(payload: string): QrisQrSvg | null {
  try {
    const qr = qrcode(0, "M");
    qr.addData(payload, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    let path = "";
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) {
          path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
        }
      }
    }
    return { size: count + quiet * 2, path };
  } catch {
    return null;
  }
}

// Convenience: dynamic payload + its QR geometry, or null when the
// payload/amount cannot produce a trustworthy dynamic QR.
export function dynamicQrisQr(
  payload: string,
  amount: number,
): (QrisQrSvg & { payload: string }) | null {
  const dynamic = dynamicQrisPayload(payload, amount);
  if (!dynamic) return null;
  const svg = qrisQrSvg(dynamic);
  return svg ? { ...svg, payload: dynamic } : null;
}
