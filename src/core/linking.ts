import { jaccard, tokens } from './text';
import type { HazardCategory, HazardObject, Report } from './types';

export const LINK_WINDOW_DAYS = 14;
export const LINK_THRESHOLD = 0.7;
export const ADJUDICATE_THRESHOLD = 0.55;

const WEIGHTS = { zone: 0.35, object: 0.3, category: 0.25, time: 0.1 } as const;

const RELATED_CATEGORIES: ReadonlyArray<readonly [HazardCategory, HazardCategory]> = [
  ['fall', 'slip_trip'],
  ['fall', 'collapse'],
  ['struck_by', 'collapse'],
  ['electrical', 'fire_explosion'],
  ['chemical', 'fire_explosion'],
  ['struck_by', 'vehicle'],
  ['caught_in', 'struck_by'],
];

/** Objects that are usually part of the same physical setup. */
const OBJECT_GROUPS: ReadonlyArray<ReadonlySet<HazardObject>> = [
  new Set<HazardObject>(['scaffold', 'ladder', 'guardrail', 'harness', 'formwork']),
  new Set<HazardObject>(['roof_edge', 'floor_opening', 'guardrail', 'harness']),
  new Set<HazardObject>(['crane', 'suspended_load']),
  new Set<HazardObject>(['forklift', 'vehicle', 'excavator']),
  new Set<HazardObject>(['electrical_panel', 'cable', 'power_tool', 'lighting']),
  new Set<HazardObject>(['machine', 'conveyor', 'power_tool']),
  new Set<HazardObject>(['gas_cylinder', 'chemical_container', 'fire_equipment']),
  new Set<HazardObject>(['stairs', 'floor_surface']),
];

/** True when two objects are the same thing or usually part of the same physical setup. */
export function relatedObjects(a: HazardObject, b: HazardObject): boolean {
  if (a === 'other' || b === 'other') return false;
  return a === b || OBJECT_GROUPS.some((g) => g.has(a) && g.has(b));
}

export type LinkReasonCode =
  | 'same_zone'
  | 'zone_text_overlap'
  | 'same_object'
  | 'related_object'
  | 'similar_detail'
  | 'same_category'
  | 'related_category'
  | 'close_in_time';

export interface LinkResult {
  score: number; // 0-1, rounded to 2 decimals
  decision: 'link' | 'adjudicate' | 'separate';
  reasons: LinkReasonCode[];
  /** Why linking was ruled out regardless of score, if it was. */
  blockedBy: 'different_site' | 'different_zone' | 'outside_window' | 'not_a_hazard' | null;
}

function daysBetween(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86_400_000;
}

function categoryScore(a: HazardCategory, b: HazardCategory): number {
  if (a === b) return a === 'other' ? 0.5 : 1;
  return RELATED_CATEGORIES.some(([x, y]) => (x === a && y === b) || (x === b && y === a)) ? 0.6 : 0;
}

function objectScore(a: Report, b: Report): { score: number; reason: LinkReasonCode | null } {
  const oa = a.analysis.object;
  const ob = b.analysis.object;
  const detail = jaccard(tokens(a.analysis.objectDetail), tokens(b.analysis.objectDetail));
  if (oa === ob && oa !== 'other') return { score: 1, reason: 'same_object' };
  if (oa === 'other' || ob === 'other') {
    return detail >= 0.5 ? { score: 0.8, reason: 'similar_detail' } : { score: 0, reason: null };
  }
  if (OBJECT_GROUPS.some((g) => g.has(oa) && g.has(ob))) return { score: 0.5, reason: 'related_object' };
  return { score: 0, reason: null };
}

/**
 * How likely two reports describe the same hazard. Pure and symmetric:
 * linkReports(a, b) equals linkReports(b, a).
 */
export function linkReports(a: Report, b: Report, opts: { anchor?: string } = {}): LinkResult {
  const none = (blockedBy: LinkResult['blockedBy']): LinkResult => ({
    score: 0,
    decision: 'separate',
    reasons: [],
    blockedBy,
  });
  if (!a.analysis.isHazard || !b.analysis.isHazard) return none('not_a_hazard');
  if (a.siteId !== b.siteId) return none('different_site');
  // For a hazard that comes back after a fix, time is measured from the fix.
  const gap = daysBetween(a.createdAt, opts.anchor ?? b.createdAt);
  if (gap > LINK_WINDOW_DAYS) return none('outside_window');
  if (a.zoneId && b.zoneId && a.zoneId !== b.zoneId) return none('different_zone');

  const reasons: LinkReasonCode[] = [];
  let zone = 0;
  if (a.zoneId && a.zoneId === b.zoneId) {
    zone = 1;
    reasons.push('same_zone');
  } else {
    // At least one zone unknown: fall back to what the workers wrote.
    const overlap = jaccard(tokens(a.analysis.locationMention), tokens(b.analysis.locationMention));
    if (overlap >= 0.5) {
      zone = 0.5;
      reasons.push('zone_text_overlap');
    }
  }

  const obj = objectScore(a, b);
  if (obj.reason) reasons.push(obj.reason);

  const cat = categoryScore(a.analysis.category, b.analysis.category);
  if (cat === 1) reasons.push('same_category');
  else if (cat > 0) reasons.push('related_category');

  const time = 1 - gap / LINK_WINDOW_DAYS;
  if (gap <= 3) reasons.push('close_in_time');

  const raw = WEIGHTS.zone * zone + WEIGHTS.object * obj.score + WEIGHTS.category * cat + WEIGHTS.time * time;
  const score = Math.round(raw * 100) / 100;
  // Without any location evidence two reports are never auto-linked, and
  // without evidence it's the same thing (object) a human-like check is needed.
  let decision: LinkResult['decision'] =
    score >= LINK_THRESHOLD ? 'link' : score >= ADJUDICATE_THRESHOLD ? 'adjudicate' : 'separate';
  if (zone === 0) decision = 'separate';
  // Auto-link only with evidence it's the same thing: the same object, or a closely matching
  // description. Related equipment (a scaffold and a ladder, a grinder and a mixer) is a
  // different hazard often enough that the AI check decides, and it defaults to "separate".
  else if (decision === 'link' && obj.reason !== 'same_object' && obj.reason !== 'similar_detail') decision = 'adjudicate';
  return { score, decision, reasons, blockedBy: null };
}
