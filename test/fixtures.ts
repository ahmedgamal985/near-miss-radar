import type { HazardAnalysis, Report, Site } from '../src/core/types';

export const SITE: Site = {
  id: 'marina',
  name: 'Dubai Marina tower',
  timeZone: 'Asia/Dubai', // UTC+4, no DST
  zones: [
    { id: 'gate-4', name: 'Gate 4', aliases: ['بوابة 4', 'gate four', 'گیٹ 4'] },
    { id: 'gate-1', name: 'Gate 1', aliases: ['بوابة 1'] },
    { id: 'gate-12', name: 'Gate 12', aliases: [] },
    { id: 'crane', name: 'Crane area', aliases: ['tower crane', 'منطقة الونش'] },
    { id: 'floor-3', name: 'Floor 3', aliases: ['level 3', 'الدور الثالث'] },
  ],
  shifts: [
    { id: 'morning', name: 'Morning', startHour: 6 },
    { id: 'evening', name: 'Evening', startHour: 14 },
    { id: 'night', name: 'Night', startHour: 22 },
  ],
};

export const OTHER_SITE: Site = { ...SITE, id: 'jebel-ali', name: 'Jebel Ali plant' };

export function analysis(overrides: Partial<HazardAnalysis> = {}): HazardAnalysis {
  return {
    isHazard: true,
    category: 'fall',
    object: 'scaffold',
    objectDetail: 'scaffold at gate 4',
    locationMention: 'gate 4',
    severity: 3,
    summary: 'Scaffold is unstable.',
    detectedLanguage: 'English',
    confidence: 0.9,
    ...overrides,
  };
}

let seq = 0;
export function report(overrides: Partial<Omit<Report, 'analysis'>> & { analysis?: Partial<HazardAnalysis> } = {}): Report {
  seq += 1;
  const { analysis: a, ...rest } = overrides;
  return {
    id: `SAFE-${seq}`,
    siteId: SITE.id,
    zoneId: 'gate-4',
    createdAt: '2026-11-10T05:00:00.000Z',
    reporterRef: `worker-${seq}`,
    anonymous: false,
    hasPhoto: false,
    analysis: analysis(a),
    ...rest,
  };
}

/** Dubai local time (UTC+4) to ISO string. */
export const dubai = (local: string) => new Date(`${local}+04:00`).toISOString();
