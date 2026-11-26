/**
 * Text helpers that work across the languages workers use on site.
 * Everything here is pure and deterministic.
 */

const DIGIT_MAP: Record<string, string> = {};
// Arabic-Indic (U+0660..0669), Extended Arabic-Indic / Urdu (U+06F0..06F9),
// Devanagari (U+0966..096F).
for (const base of [0x0660, 0x06f0, 0x0966]) {
  for (let d = 0; d <= 9; d++) DIGIT_MAP[String.fromCharCode(base + d)] = String(d);
}

/** Lower-case, unify digits, drop diacritics and punctuation, collapse spaces. */
export function normalizeText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[٠-٩۰-۹०-९]/g, (ch) => DIGIT_MAP[ch] ?? ch)
    // Latin combining marks and Arabic harakat/tatweel.
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    // Unify common Arabic letter variants.
    .replace(/[آأإ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    // Keep combining marks (\p{M}): Devanagari and Urdu vowel signs are part of words.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const ARABIC_PREFIX = /^(?:وال|بال|فال|كال|لل|ال)(?=\p{L}{2})/u;

/** Remove the Arabic definite article and attached prepositions ("السقالة" -> "سقالة"). */
export function stripArabicPrefix(token: string): string {
  return token.replace(ARABIC_PREFIX, '');
}

/** Normalized text with Arabic prefixes stripped from every word. */
export function normalizeForMatching(input: string): string {
  return normalizeText(input).split(' ').map(stripArabicPrefix).join(' ');
}

/** Normalized word tokens; very short tokens are dropped unless numeric. */
export function tokens(input: string): string[] {
  const norm = normalizeText(input);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length > 1 || /\d/.test(t));
}

/** Jaccard similarity of two token sets, 0..1. */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}
