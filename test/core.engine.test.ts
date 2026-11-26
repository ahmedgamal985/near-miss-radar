import { describe, expect, it } from 'vitest';
import {
  TransitionError,
  assignReport,
  dismissCluster,
  reassess,
  reopenCluster,
  resolveCluster,
  startFix,
  type AssignOutput,
} from '../src/core/clustering';
import { linkReports } from '../src/core/linking';
import { assessRisk, dedupeRepeats } from '../src/core/risk';
import type { Report, RiskCluster } from '../src/core/types';
import { OTHER_SITE, SITE, dubai, report } from './fixtures';

/** Feed reports through the engine in order, like the production pipeline does. */
function run(reports: Report[], now: Date, adjudicated: Record<string, boolean> = {}) {
  let clusters: RiskCluster[] = [];
  const byId = new Map<string, Report>();
  const events: AssignOutput['event'][] = [];
  for (const r of reports) {
    byId.set(r.id, r);
    const out = assignReport({ site: SITE, report: r, clusters, reportsById: byId, now, adjudicated });
    events.push(out.event);
    if (out.cluster) clusters = [...clusters.filter((c) => c.id !== out.cluster!.id), out.cluster];
  }
  return { clusters, byId, events };
}

describe('linkReports', () => {
  it('links the same hazard in the same zone and is symmetric', () => {
    const a = report({ createdAt: dubai('2026-11-08T07:00:00') });
    const b = report({ createdAt: dubai('2026-11-10T23:00:00'), analysis: { category: 'struck_by', objectDetail: 'nail on scaffold' } });
    const ab = linkReports(a, b);
    expect(ab.decision).toBe('link');
    expect(ab.reasons).toContain('same_zone');
    expect(ab.reasons).toContain('same_object');
    expect(linkReports(b, a)).toEqual(ab);
  });
  it('never links across sites, zones, or a 14-day gap', () => {
    const a = report();
    expect(linkReports(a, report({ siteId: OTHER_SITE.id })).blockedBy).toBe('different_site');
    expect(linkReports(a, report({ zoneId: 'crane' })).blockedBy).toBe('different_zone');
    expect(linkReports(a, report({ createdAt: '2026-11-30T05:00:00.000Z' })).blockedBy).toBe('outside_window');
  });
  it('ignores reports the AI judged not to be hazards', () => {
    expect(linkReports(report(), report({ analysis: { isHazard: false } })).blockedBy).toBe('not_a_hazard');
  });
  it('keeps different hazards in the same zone apart', () => {
    const scaffold = report();
    const cable = report({ analysis: { category: 'electrical', object: 'cable', objectDetail: 'exposed wire' } });
    expect(linkReports(scaffold, cable).decision).toBe('separate');
  });
  it('sends same-zone, same-category but different objects to AI adjudication', () => {
    const scaffold = report();
    const opening = report({ analysis: { object: 'floor_opening', objectDetail: 'uncovered hole' } });
    expect(linkReports(scaffold, opening).decision).toBe('adjudicate');
  });
  it('uses location text when the zone is unknown, and never links without any location evidence', () => {
    const a = report({ zoneId: null, analysis: { locationMention: 'north stair core' } });
    const b = report({ zoneId: null, analysis: { locationMention: 'stair core north side' } });
    expect(linkReports(a, b).reasons).toContain('zone_text_overlap');
    const c = report({ zoneId: null, analysis: { locationMention: '' } });
    expect(linkReports(a, c).decision).toBe('separate');
  });
});

describe('dedupeRepeats and assessRisk', () => {
  it('counts one person repeating themselves within 12 hours once', () => {
    const burst = [0, 1, 2, 3, 4].map((h) =>
      report({ reporterRef: 'same-person', createdAt: dubai(`2026-11-10T0${h + 5}:00:00`), analysis: { severity: h === 2 ? 4 : 3 } }),
    );
    const kept = dedupeRepeats(burst);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.analysis.severity).toBe(4);
  });
  it('explains every point and caps at 100', () => {
    const now = new Date(dubai('2026-11-12T10:00:00'));
    const reports = [
      report({ createdAt: dubai('2026-11-08T07:00:00'), analysis: { severity: 3 } }),
      report({ createdAt: dubai('2026-11-10T23:00:00'), analysis: { severity: 4 } }),
      report({ createdAt: dubai('2026-11-11T09:00:00'), hasPhoto: true, analysis: { severity: 5, confidence: 0.95 } }),
    ];
    const risk = assessRisk(SITE, reports, now, { recurred: true });
    expect(risk.score).toBeLessThanOrEqual(100);
    expect(risk.factors.reduce((s, f) => s + f.points, 0)).toBe(risk.score);
    expect(risk.level).toBe('high');
  });
  it('treats one credible potentially-fatal report as high on its own', () => {
    const risk = assessRisk(SITE, [report({ analysis: { severity: 5, confidence: 0.9 } })], new Date('2026-11-10T06:00:00Z'));
    expect(risk.level).toBe('high');
    expect(risk.factors.map((f) => f.code)).toContain('critical_single_report');
  });
  it('does not panic over a low-confidence fatal report', () => {
    const risk = assessRisk(SITE, [report({ analysis: { severity: 5, confidence: 0.4 } })], new Date('2026-11-10T06:00:00Z'));
    expect(risk.level).toBe('rising');
  });
  it('never gives negative points for old corroborating reports', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    const risk = assessRisk(SITE, [report({ createdAt: '2026-11-01T05:00:00Z' }), report({ createdAt: '2026-11-01T06:00:00Z' })], now);
    expect(risk.factors.every((f) => f.points >= 0)).toBe(true);
  });
  it('returns zero for non-hazards', () => {
    expect(assessRisk(SITE, [report({ analysis: { isHazard: false } })], new Date()).score).toBe(0);
  });
});

describe('golden scenario: the Gate 4 scaffold', () => {
  const reports = [
    report({ id: 'R1', reporterRef: 'rami', createdAt: dubai('2026-11-08T07:10:00'), analysis: { severity: 3, objectDetail: 'scaffold shaking', detectedLanguage: 'Arabic' } }),
    report({ id: 'R2', reporterRef: 'imran', createdAt: dubai('2026-11-10T23:40:00'), analysis: { category: 'struck_by', severity: 3, objectDetail: 'nail sticking out of scaffold', detectedLanguage: 'Urdu' } }),
    report({ id: 'R3', reporterRef: 'anon-K7Q2', anonymous: true, hasPhoto: true, createdAt: dubai('2026-11-11T10:05:00'), analysis: { severity: 4, objectDetail: 'cracked plank on scaffold step', confidence: 0.85 } }),
  ];
  const now = new Date(dubai('2026-11-11T10:06:00'));
  const { clusters, events } = run(reports, now);

  it('connects all three reports into one risk story', () => {
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.reportIds).toEqual(['R1', 'R2', 'R3']);
    expect(clusters[0]!.category).toBe('fall');
    expect(clusters[0]!.object).toBe('scaffold');
  });
  it('escalates to high with the right reasons', () => {
    const c = clusters[0]!;
    expect(c.risk.level).toBe('high');
    const codes = c.risk.factors.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['independent_reporters', 'multiple_shifts', 'getting_worse', 'accelerating', 'photo_evidence']));
    expect(events.at(-1)).toMatchObject({ kind: 'joined', escalated: true, level: 'high' });
  });
  it('is idempotent when the same report is processed twice (queue retry)', () => {
    const byId = new Map(reports.map((r) => [r.id, r] as const));
    const again = assignReport({ site: SITE, report: reports[2]!, clusters, reportsById: byId, now });
    expect(again.event).toEqual({ kind: 'already_assigned', clusterId: clusters[0]!.id });
    expect(again.cluster).toBeNull();
  });
});

describe('golden scenario: unrelated reports stay apart', () => {
  it('creates separate stories for different zones and hazards on the same day', () => {
    const { clusters } = run(
      [
        report({ zoneId: 'gate-4' }),
        report({ zoneId: 'crane', analysis: { category: 'struck_by', object: 'suspended_load', objectDetail: 'load swinging' } }),
        report({ zoneId: 'gate-4', analysis: { category: 'electrical', object: 'cable', objectDetail: 'exposed live wire' } }),
        report({ zoneId: 'floor-3', analysis: { category: 'slip_trip', object: 'floor_surface', objectDetail: 'oil spill' } }),
      ],
      new Date('2026-11-10T12:00:00Z'),
    );
    expect(clusters).toHaveLength(4);
  });
});

describe('golden scenario: borderline match needs the AI', () => {
  it('asks for adjudication, then follows the verdict', () => {
    const a = report({ id: 'B1' });
    const b = report({ id: 'B2', reporterRef: 'other', analysis: { object: 'floor_opening', objectDetail: 'hole next to scaffold' } });
    const now = new Date('2026-11-10T12:00:00Z');
    const first = run([a, b], now);
    expect(first.events[1]).toEqual({ kind: 'needs_adjudication', clusterIds: ['rc-B1'] });
    expect(run([a, b], now, { 'rc-B1': true }).clusters).toHaveLength(1);
    expect(run([a, b], now, { 'rc-B1': false }).clusters).toHaveLength(2);
  });
});

describe('golden scenario: lifecycle', () => {
  const now = new Date('2026-11-12T12:00:00Z');
  const base = run([report({ id: 'L1' }), report({ id: 'L2', createdAt: '2026-11-11T05:00:00.000Z' })], now);
  const cluster = base.clusters[0]!;

  it('moves through fixing to resolved and rejects invalid transitions', () => {
    const fixing = startFix(cluster, 'SAFE-112');
    expect(fixing.status).toBe('fixing');
    const resolved = resolveCluster(fixing, now);
    expect(resolved.status).toBe('resolved');
    expect(resolveCluster(resolved, now)).toBe(resolved);
    expect(() => startFix(resolved, 'SAFE-113')).toThrow(TransitionError);
    expect(() => dismissCluster(resolved, 'nope', now)).toThrow(TransitionError);
    expect(() => startFix(cluster, '  ')).toThrow(TransitionError);
  });

  it('reopens as recurred when the hazard comes back, scoring only post-fix reports', () => {
    const resolved = resolveCluster(startFix(cluster, 'SAFE-112'), now);
    const byId = new Map(base.byId);
    const back = report({ id: 'L3', reporterRef: 'new-person', createdAt: '2026-11-20T05:00:00.000Z' });
    byId.set(back.id, back);
    const out = assignReport({ site: SITE, report: back, clusters: [resolved], reportsById: byId, now: new Date('2026-11-20T06:00:00Z') });
    expect(out.event).toMatchObject({ kind: 'joined', recurred: true, reopened: true });
    const c = out.cluster!;
    expect(c.status).toBe('open');
    expect(c.fixIssueKey).toBeNull();
    expect(c.scoringSince).toBe(resolved.closedAt);
    expect(c.risk.factors.map((f) => f.code)).toContain('recurred');
    expect(c.risk.factors.map((f) => f.code)).not.toContain('independent_reporters');
  });

  it('does not reopen a resolved story after the 30-day window', () => {
    const resolved = resolveCluster(cluster, now);
    const byId = new Map(base.byId);
    const late = report({ id: 'L4', createdAt: '2026-12-20T05:00:00.000Z' });
    byId.set(late.id, late);
    const out = assignReport({ site: SITE, report: late, clusters: [resolved], reportsById: byId, now: new Date('2026-12-20T06:00:00Z') });
    expect(out.event.kind).toBe('created');
  });

  it('requires a reason to dismiss, and only reopens a dismissed story when it becomes high', () => {
    expect(() => dismissCluster(cluster, ' ', now)).toThrow(TransitionError);
    const dismissed = dismissCluster(cluster, 'Scaffold already tagged out', now);
    expect(dismissed.dismissReason).toBe('Scaffold already tagged out');
    const byId = new Map(base.byId);
    const mild = report({ id: 'L5', reporterRef: 'p5', createdAt: '2026-11-12T06:00:00.000Z', analysis: { severity: 1 } });
    byId.set(mild.id, mild);
    const stays = assignReport({ site: SITE, report: mild, clusters: [dismissed], reportsById: byId, now });
    expect(stays.cluster!.status).toBe('dismissed');
    const fatal = report({ id: 'L6', reporterRef: 'p6', createdAt: '2026-11-12T07:00:00.000Z', analysis: { severity: 5, confidence: 0.9 } });
    byId.set(fatal.id, fatal);
    const reopened = assignReport({ site: SITE, report: fatal, clusters: [stays.cluster!], reportsById: byId, now });
    expect(reopened.cluster!.status).toBe('open');
    expect(reopenCluster(dismissed).status).toBe('open');
    expect(() => reopenCluster(cluster)).toThrow(TransitionError);
  });

  it('lets risk fade as reports age', () => {
    const later = reassess(SITE, cluster, base.byId, new Date('2026-12-05T00:00:00Z'));
    expect(later.risk.score).toBeLessThan(cluster.risk.score);
  });
});
