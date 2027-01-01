import { z } from "zod";

// Shared between the waiver form and /api/public/fn/guest-waiver (client-safe: no secrets).
export const WAIVER_BANKS = ["البنك الأهلي السعودي (SNB)", "مصرف الراجحي", "مصرف الإنماء", "بنك الرياض", "البنك السعودي الأول (SAB)", "البنك السعودي الفرنسي", "بنك البلاد", "بنك الجزيرة", "البنك العربي الوطني", "البنك السعودي للاستثمار", "بنك التنمية الاجتماعية", "شركة تمويلية أخرى"] as const;
export const WAIVER_PRODUCT_TYPES = ["تمويل شخصي", "تمويل عقاري", "تمويل سيارات", "تمويل تأجيري", "بطاقة ائتمانية", "تمويل أعمال", "أخرى"] as const;
export const WAIVER_JOBS = ["موظف قطاع حكومي", "موظف قطاع خاص", "متقاعد", "عاطل عن العمل", "عمل حر", "أخرى"] as const;
export const WAIVER_DOC_TYPES = ["تقرير طبي", "قرار إنهاء خدمة", "إثبات عجز", "شهادة وفاة", "كشف حساب تمويلي", "خطاب من البنك", "مستند آخر"] as const;

export const WAIVER_MAX_FILES = 6;
export const WAIVER_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const WAIVER_MAX_SIGNATURE_BYTES = 600 * 1024;
export const WAIVER_SIGNATURE_PREFIX = "data:image/png;base64,";

const name = z.string().trim().min(1).max(40);

export const guestWaiverSchema = z.object({
  first: name, middle: name, last: name,
  nationalId: z.string().regex(/^[12]\d{9}$/),
  phone: z.string().regex(/^05\d{8}$/),
  email: z.string().trim().email().max(120),
  region: z.string().trim().min(1).max(60),
  city: z.string().trim().min(1).max(60),
  age: z.number().int().min(18).max(120),
  job: z.string().trim().min(1).max(40),
  bank: z.string().trim().min(1).max(80),
  summary: z.string().max(1500).optional().default(""),
  website: z.string().max(0).optional(),
  products: z.array(z.object({
    type: z.string().trim().min(1).max(40),
    account: z.string().trim().regex(/^\d*$/).max(40).optional().default(""),
    amount: z.number().positive().max(100_000_000),
  })).min(1).max(10),
  attachments: z.array(z.object({ type: z.enum(WAIVER_DOC_TYPES) })).max(WAIVER_MAX_FILES).optional().default([]),
  // Both consents are mandatory: authorization + terms.
  accepted: z.tuple([z.literal(true), z.literal(true)]),
  signature: z.string().startsWith(WAIVER_SIGNATURE_PREFIX).max(Math.ceil(WAIVER_MAX_SIGNATURE_BYTES * 1.4)),
});
export type GuestWaiverInput = z.infer<typeof guestWaiverSchema>;

/** Identify an allowed upload from its first bytes (never trust the name or the declared type). */
export function sniffFile(b: Uint8Array): { ext: string; mime: string } | null {
  const at = (i: number) => b[i] ?? -1;
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46) return { ext: "pdf", mime: "application/pdf" };
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return { ext: "png", mime: "image/png" };
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return { ext: "webp", mime: "image/webp" };
  return null;
}

export function decodeSignature(dataUrl: string): Uint8Array | null {
  if (!dataUrl.startsWith(WAIVER_SIGNATURE_PREFIX)) return null;
  try {
    const bin = atob(dataUrl.slice(WAIVER_SIGNATURE_PREFIX.length));
    if (bin.length < 100 || bin.length > WAIVER_MAX_SIGNATURE_BYTES) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return sniffFile(bytes)?.ext === "png" ? bytes : null;
  } catch { return null; }
}
