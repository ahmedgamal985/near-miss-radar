import { normalizeText, tokens } from './text';
import type { ShiftDefinition, Site, Zone } from './types';

/**
 * Find the zone a free-text location refers to. Returns null when nothing
 * matches clearly; we never guess between two zones.
 */
export function resolveZone(site: Site, locationText: string): Zone | null {
  const text = ` ${normalizeText(locationText)} `;
  if (text.trim() === '') return null;

  let best: { zone: Zone; len: number } | null = null;
  let tie = false;
  for (const zone of site.zones) {
    for (const name of [zone.name, ...zone.aliases]) {
      const needle = normalizeText(name);
      if (!needle) continue;
      // Whole-phrase match so "gate 1" does not match "gate 12".
      if (text.includes(` ${needle} `)) {
        if (!best || needle.length > best.len) {
          tie = false;
          best = { zone, len: needle.length };
        } else if (needle.length === best.len && best.zone.id !== zone.id) {
          tie = true;
        }
      }
    }
  }
  return best && !tie ? best.zone : null;
}

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();
/** Building a formatter is expensive; reuse one per time zone. */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = FORMATTERS.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    FORMATTERS.set(timeZone, f);
  }
  return f;
}

/** Local calendar date (YYYY-MM-DD) and hour in the site's time zone. */
export function localDateHour(iso: string, timeZone: string): { date: string; hour: number } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${iso}`);
  const parts = formatterFor(timeZone).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

function previousDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Which shift a timestamp belongs to, as a stable key like
 * "2026-11-15/night". Hours before the first shift of the day belong to the
 * previous day's last shift (a night shift that crosses midnight).
 */
export function shiftKey(site: Site, iso: string): string {
  const { date, hour } = localDateHour(iso, site.timeZone);
  const shifts: ShiftDefinition[] = [...site.shifts].sort((a, b) => a.startHour - b.startHour);
  if (shifts.length === 0) return `${date}/all-day`;
  const first = shifts[0]!;
  if (hour < first.startHour) {
    return `${previousDate(date)}/${shifts[shifts.length - 1]!.id}`;
  }
  let current = first;
  for (const s of shifts) if (hour >= s.startHour) current = s;
  return `${date}/${current.id}`;
}

/** Basic structural checks so bad configuration fails loudly, not silently. */
export function validateSite(site: Site): string[] {
  const problems: string[] = [];
  if (!site.name.trim()) problems.push('Site needs a name.');
  try {
    new Intl.DateTimeFormat('en', { timeZone: site.timeZone });
  } catch {
    problems.push(`Unknown time zone "${site.timeZone}".`);
  }
  const ids = new Set<string>();
  const names = new Map<string, string>();
  for (const z of site.zones) {
    if (ids.has(z.id)) problems.push(`Duplicate zone id "${z.id}".`);
    ids.add(z.id);
    for (const n of [z.name, ...z.aliases]) {
      const key = normalizeText(n);
      if (!key) continue;
      const owner = names.get(key);
      if (owner && owner !== z.id) problems.push(`"${n}" is used by more than one zone.`);
      names.set(key, z.id);
    }
    if (tokens(z.name).length === 0) problems.push(`Zone "${z.id}" needs a readable name.`);
  }
  const hours = new Set<number>();
  for (const s of site.shifts) {
    if (!Number.isInteger(s.startHour) || s.startHour < 0 || s.startHour > 23) {
      problems.push(`Shift "${s.name}" has an invalid start hour.`);
    }
    if (hours.has(s.startHour)) problems.push(`Two shifts start at ${s.startHour}:00.`);
    hours.add(s.startHour);
  }
  return problems;
}
