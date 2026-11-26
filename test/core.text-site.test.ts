import { describe, expect, it } from 'vitest';
import { localDateHour, resolveZone, shiftKey, validateSite } from '../src/core/site';
import { jaccard, normalizeText, tokens } from '../src/core/text';
import { HazardAnalysisSchema } from '../src/core/types';
import { SITE, analysis, dubai } from './fixtures';

describe('normalizeText', () => {
  it('unifies Arabic-Indic, Urdu and Devanagari digits', () => {
    expect(normalizeText('بوابة ٤')).toBe(normalizeText('بوابة 4'));
    expect(normalizeText('گیٹ ۴')).toContain('4');
    expect(normalizeText('गेट ४')).toContain('4');
  });
  it('drops punctuation, case and Arabic diacritics', () => {
    expect(normalizeText('  Gate-4!!  ')).toBe('gate 4');
    expect(normalizeText('السَّقالة')).toBe(normalizeText('السقاله'));
  });
  it('handles empty input', () => {
    expect(normalizeText('')).toBe('');
    expect(tokens('   ')).toEqual([]);
  });
});

describe('jaccard', () => {
  it('is 0 for two empty sets and 1 for identical sets', () => {
    expect(jaccard([], [])).toBe(0);
    expect(jaccard(['a', 'b'], ['b', 'a'])).toBe(1);
  });
});

describe('resolveZone', () => {
  it('matches names and aliases in any language and digit style', () => {
    expect(resolveZone(SITE, 'near Gate 4 entrance')?.id).toBe('gate-4');
    expect(resolveZone(SITE, 'السقالة عند بوابة ٤')?.id).toBe('gate-4');
    expect(resolveZone(SITE, 'گیٹ ۴ کے پاس')?.id).toBe('gate-4');
    expect(resolveZone(SITE, 'by the tower crane')?.id).toBe('crane');
  });
  it('does not confuse Gate 1 with Gate 12', () => {
    expect(resolveZone(SITE, 'at gate 12')?.id).toBe('gate-12');
    expect(resolveZone(SITE, 'at gate 1 today')?.id).toBe('gate-1');
  });
  it('returns null when nothing or two zones match equally', () => {
    expect(resolveZone(SITE, 'somewhere outside')).toBeNull();
    expect(resolveZone(SITE, '')).toBeNull();
    expect(resolveZone(SITE, 'between gate 1 and gate 4')).toBeNull();
  });
});

describe('shifts', () => {
  it('works out the local date and hour in the site time zone', () => {
    expect(localDateHour('2026-11-10T20:30:00Z', 'Asia/Dubai')).toEqual({ date: '2026-11-11', hour: 0 });
  });
  it('assigns shifts and puts after-midnight hours in the previous night shift', () => {
    expect(shiftKey(SITE, dubai('2026-11-10T07:00:00'))).toBe('2026-11-10/morning');
    expect(shiftKey(SITE, dubai('2026-11-10T15:00:00'))).toBe('2026-11-10/evening');
    expect(shiftKey(SITE, dubai('2026-11-10T23:30:00'))).toBe('2026-11-10/night');
    expect(shiftKey(SITE, dubai('2026-11-11T03:00:00'))).toBe('2026-11-10/night');
  });
  it('handles a site with no shifts configured', () => {
    expect(shiftKey({ ...SITE, shifts: [] }, dubai('2026-11-10T07:00:00'))).toBe('2026-11-10/all-day');
  });
  it('rejects invalid dates', () => {
    expect(() => shiftKey(SITE, 'not a date')).toThrow(RangeError);
  });
});

describe('validateSite', () => {
  it('accepts the demo site', () => {
    expect(validateSite(SITE)).toEqual([]);
  });
  it('catches bad time zones, duplicate aliases and clashing shifts', () => {
    const problems = validateSite({
      ...SITE,
      timeZone: 'Mars/Olympus',
      zones: [...SITE.zones, { id: 'gate-4b', name: 'Gate four', aliases: ['gate 4'] }],
      shifts: [...SITE.shifts, { id: 'x', name: 'Extra', startHour: 6 }],
    });
    expect(problems.join(' ')).toMatch(/time zone/);
    expect(problems.join(' ')).toMatch(/more than one zone/);
    expect(problems.join(' ')).toMatch(/Two shifts start at 6/);
  });
});

describe('HazardAnalysisSchema', () => {
  it('accepts valid AI output', () => {
    expect(HazardAnalysisSchema.safeParse(analysis()).success).toBe(true);
  });
  it('rejects out-of-range or unknown values', () => {
    expect(HazardAnalysisSchema.safeParse(analysis({ severity: 6 })).success).toBe(false);
    expect(HazardAnalysisSchema.safeParse({ ...analysis(), category: 'aliens' }).success).toBe(false);
    expect(HazardAnalysisSchema.safeParse({ ...analysis(), confidence: 1.5 }).success).toBe(false);
    expect(HazardAnalysisSchema.safeParse({ ...analysis(), summary: '' }).success).toBe(false);
  });
});
