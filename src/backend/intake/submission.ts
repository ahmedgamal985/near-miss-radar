import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HAZARD_CATEGORIES } from '../../core/types';

export const MAX_TEXT = 2000;
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_BODY_CHARS = 5 * 1024 * 1024;
/** No 0/O, 1/I/L: easy to read out loud and type back. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TRACKING_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

const PhotoSchema = z
  .string()
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, 'Photo must be a JPEG, PNG or WebP image.')
  .refine((s) => Math.floor(((s.length - s.indexOf(',') - 1) * 3) / 4) <= MAX_PHOTO_BYTES, 'Photo is too large.');

export const SubmissionSchema = z
  .object({
    site: z.string().min(1).max(64),
    t: z.string().length(32),
    zone: z.string().max(64).nullable().default(null),
    hazard: z.enum(HAZARD_CATEGORIES).nullable().default(null),
    text: z.string().max(MAX_TEXT).default(''),
    anonymous: z.boolean().default(true),
    name: z.string().trim().max(80).default(''),
    /** Random per-phone id the page keeps in local storage. Required: it is what stops one person posing as many. */
    device: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    /** Random id per form, so a retried send doesn't file the report twice. */
    submission: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).nullable().default(null),
    photo: PhotoSchema.nullable().default(null),
    /** "Still there?" from the status page: the tracking code of a fixed report whose hazard is back. */
    stillThere: z.string().regex(TRACKING_CODE).nullable().default(null),
    /** Honeypot: hidden from people, filled in by bots. Must stay empty. */
    website: z.string().max(0, 'Invalid submission.').default(''),
  })
  .refine((s) => s.text.trim().length > 0 || s.photo !== null || s.hazard !== null || s.stillThere !== null, {
    message: 'Add a few words, a photo, or pick what you saw.',
  });
export type Submission = z.infer<typeof SubmissionSchema>;

export function newTrackingCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** 32-char URL-safe token for QR codes. */
export function newIntakeToken(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars[randomInt(chars.length)];
  return out;
}

/** Constant-time comparison so the token can't be guessed by timing. */
export function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Hash the phone's random id with the site token so the stored value can't be
 * linked across sites or back to the phone.
 */
export function reporterKey(device: string | null, siteToken: string): string | null {
  if (!device) return null;
  return createHash('sha256').update(`${siteToken}:${device}`).digest('base64url').slice(0, 22);
}

/** True when the bytes really are the image type the browser claimed. */
export function photoMatchesType(bytes: Buffer, contentType: string): boolean {
  if (contentType === 'image/jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === 'image/webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

/** A worker's name: letters, marks, spaces and simple punctuation only (no URLs, no markup). */
export function cleanName(name: string): string {
  return name.replace(/[^\p{L}\p{M}\s'.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function decodePhoto(dataUrl: string): { bytes: Buffer; contentType: string; filename: string } {
  const [head, b64 = ''] = dataUrl.split(',');
  const contentType = /data:(image\/[a-z]+);/.exec(head ?? '')?.[1] ?? 'image/jpeg';
  const ext = contentType.split('/')[1] === 'jpeg' ? 'jpg' : contentType.split('/')[1];
  return { bytes: Buffer.from(b64, 'base64'), contentType, filename: `hazard-photo.${ext}` };
}
