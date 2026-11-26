import { shiftKey } from './site';
import type { Report, RiskAssessment, RiskFactor, RiskLevel, Site } from './types';

export const HIGH_AT = 70;
export const RISING_AT = 45;
/** Weight of a report halves every this many days. */
export const HALF_LIFE_DAYS = 7;
/** Repeats by the same person within this window count once. */
export const REPEAT_WINDOW_HOURS = 12;

const ageDays = (iso: string, now: Date) => Math.max(0, (now.getTime() - new Date(iso).getTime()) / 86_400_000);

/**
 * Collapse repeats: the same reporter sending the same hazard again within
 * REPEAT_WINDOW_HOURS counts once (we keep the most severe of the burst).
 */
export function dedupeRepeats(reports: readonly Report[]): Report[] {
  const sorted = [...reports].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const kept: Report[] = [];
  const lastByReporter = new Map<string, number>(); // reporterRef -> index in kept
  for (const r of sorted) {
    const idx = lastByReporter.get(r.reporterRef);
    if (idx !== undefined) {
      const prev = kept[idx]!;
      const hours = (new Date(r.createdAt).getTime() - new Date(prev.createdAt).getTime()) / 3_600_000;
      if (hours <= REPEAT_WINDOW_HOURS) {
        // Keep the worst description and any photo from the burst.
        if (r.analysis.severity > prev.analysis.severity) kept[idx] = { ...r, createdAt: prev.createdAt, hasPhoto: prev.hasPhoto || r.hasPhoto };
        else if (r.hasPhoto && !prev.hasPhoto) kept[idx] = { ...prev, hasPhoto: true };
        continue;
      }
    }
    lastByReporter.set(r.reporterRef, kept.length);
    kept.push(r);
  }
  return kept;
}

/** QR reports from different phones within this window count as one reporter. */
export const QR_BURST_MINUTES = 60;

/**
 * Group reporters that are really independent. Named and portal reporters are
 * each their own group. Pseudonymous QR phones that report within the same
 * hour are grouped together: one person with several phones (or a script)
 * can't fake "many different people", and real coworkers reporting together
 * still count once, which is the conservative choice.
 */
export function independentGroups(reports: readonly Report[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  for (const r of reports) if (!parent.has(r.reporterRef)) parent.set(r.reporterRef, r.reporterRef);
  const qr = reports.filter((r) => r.reporterRef.startsWith('qr:')).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = 1; i < qr.length; i++) {
    const gap = (new Date(qr[i]!.createdAt).getTime() - new Date(qr[i - 1]!.createdAt).getTime()) / 60_000;
    if (gap <= QR_BURST_MINUTES) parent.set(find(qr[i]!.reporterRef), find(qr[i - 1]!.reporterRef));
  }
  const out = new Map<string, string>();
  for (const ref of parent.keys()) out.set(ref, find(ref));
  return out;
}

function levelFor(score: number): RiskLevel {
  return score >= HIGH_AT ? 'high' : score >= RISING_AT ? 'rising' : 'watch';
}

/**
 * Score a group of reports about one hazard. Pure: same input, same output.
 * Every point added is explained by a factor the UI can show.
 */
export function assessRisk(
  site: Site,
  reports: readonly Report[],
  now: Date,
  opts: { recurred?: boolean } = {},
): RiskAssessment {
  const hazards = dedupeRepeats(reports.filter((r) => r.analysis.isHazard));
  if (hazards.length === 0) return { score: 0, level: 'watch', factors: [] };

  const factors: RiskFactor[] = [];
  const add = (f: RiskFactor) => {
    if (f.points !== 0) factors.push({ ...f, points: Math.round(f.points) });
  };

  const maxSeverity = Math.max(...hazards.map((r) => r.analysis.severity));
  add({ code: 'severity', label: `Potential severity ${maxSeverity} of 5`, points: maxSeverity * 10 });

  const groupOf = independentGroups(hazards);
  const weight = (r: Report) => 0.5 ** (ageDays(r.createdAt, now) / HALF_LIFE_DAYS);
  // Recency-weighted count of independent reporters (latest report per group).
  const latestByGroup = new Map<string, Report>();
  for (const r of hazards) {
    const g = groupOf.get(r.reporterRef)!;
    const cur = latestByGroup.get(g);
    if (!cur || r.createdAt > cur.createdAt) latestByGroup.set(g, r);
  }
  const independent = latestByGroup.size;
  const people = new Set(hazards.map((r) => r.reporterRef)).size;
  const effective = [...latestByGroup.values()].reduce((s, r) => s + weight(r), 0);
  if (independent > 1) {
    add({
      code: 'independent_reporters',
      // QR reports from different phones within an hour count once, so say so instead of
      // showing a number that disagrees with the reporter count elsewhere.
      label:
        people > independent
          ? `${people} people reported it (${independent} counted as independent)`
          : `${independent} different people reported it`,
      points: Math.max(0, Math.min(25, (effective - 1) * 12)),
    });
  }

  const shifts = new Set(hazards.map((r) => shiftKey(site, r.createdAt)));
  // Each extra shift means the hazard survived another handover unfixed.
  if (shifts.size > 1) add({ code: 'multiple_shifts', label: `Seen on ${shifts.size} different shifts`, points: Math.min(15, (shifts.size - 1) * 5) });

  const chrono = [...hazards].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (chrono.length >= 2) {
    const first = chrono[0]!.analysis.severity;
    const last = chrono[chrono.length - 1]!.analysis.severity;
    if (last > first) add({ code: 'getting_worse', label: 'Later reports describe it as worse', points: 10 });
  }
  if (chrono.length >= 3) {
    const t = chrono.map((r) => new Date(r.createdAt).getTime());
    const lastGap = t[t.length - 1]! - t[t.length - 2]!;
    const prevGap = t[t.length - 2]! - t[t.length - 3]!;
    if (lastGap < prevGap) add({ code: 'accelerating', label: 'Reports are coming in faster', points: 5 });
  }
  if (hazards.some((r) => r.hasPhoto)) add({ code: 'photo_evidence', label: 'Photo evidence attached', points: 5 });
  if (opts.recurred) add({ code: 'recurred', label: 'Came back after being fixed', points: 10 });

  // Cap at 100 by trimming the least important factors last-in-first-out,
  // so the listed factors always add up to exactly the score shown.
  let overflow = factors.reduce((s, f) => s + f.points, 0) - 100;
  for (let i = factors.length - 1; i >= 0 && overflow > 0; i--) {
    const cut = Math.min(factors[i]!.points, overflow);
    factors[i] = { ...factors[i]!, points: factors[i]!.points - cut };
    overflow -= cut;
  }
  for (let i = factors.length - 1; i >= 0; i--) if (factors[i]!.points <= 0) factors.splice(i, 1);
  let score = factors.reduce((s, f) => s + f.points, 0);

  // A single credible report of a potentially fatal hazard needs action now.
  const critical = hazards.some((r) => r.analysis.severity === 5 && r.analysis.confidence >= 0.7);
  if (critical && score < HIGH_AT) {
    factors.push({ code: 'critical_single_report', label: 'Could kill someone', points: HIGH_AT - score });
    score = HIGH_AT;
  }

  return { score, level: levelFor(score), factors };
}
