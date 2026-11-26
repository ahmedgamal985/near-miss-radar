import { linkReports, type LinkResult } from './linking';
import { assessRisk } from './risk';
import type { HazardCategory, HazardObject, Report, RiskCluster, RiskLevel, Site } from './types';

/** A resolved risk story reopens if the hazard is reported again within this many days. */
export const RECUR_WINDOW_DAYS = 30;

const LEVEL_RANK: Record<RiskLevel, number> = { watch: 0, rising: 1, high: 2 };

export type AssignEvent =
  | { kind: 'not_a_hazard' }
  | { kind: 'already_assigned'; clusterId: string }
  | { kind: 'needs_adjudication'; clusterIds: string[] }
  | { kind: 'created'; clusterId: string; level: RiskLevel }
  | {
      kind: 'joined';
      clusterId: string;
      link: LinkResult;
      previousLevel: RiskLevel;
      level: RiskLevel;
      escalated: boolean;
      recurred: boolean;
      reopened: boolean;
    };

export interface AssignInput {
  site: Site;
  report: Report;
  clusters: readonly RiskCluster[];
  /** Every report referenced by the given clusters, plus the new one. */
  reportsById: ReadonlyMap<string, Report>;
  now: Date;
  /** AI verdicts for borderline clusters, keyed by cluster id. */
  adjudicated?: Readonly<Record<string, boolean>>;
}

export interface AssignOutput {
  event: AssignEvent;
  /** The created or changed cluster, if any. Other clusters are untouched. */
  cluster: RiskCluster | null;
}

function membersOf(cluster: RiskCluster, reportsById: ReadonlyMap<string, Report>): Report[] {
  return cluster.reportIds.map((id) => reportsById.get(id)).filter((r): r is Report => r !== undefined);
}

/** Members that still count toward the score. */
function scoredMembers(members: readonly Report[], since: string | null): Report[] {
  return since ? members.filter((r) => r.createdAt > since) : [...members];
}

function isCandidate(cluster: RiskCluster, report: Report, now: Date): boolean {
  if (cluster.siteId !== report.siteId) return false;
  if (cluster.status === 'resolved') {
    const closed = cluster.closedAt ? new Date(cluster.closedAt).getTime() : 0;
    return (now.getTime() - closed) / 86_400_000 <= RECUR_WINDOW_DAYS;
  }
  return true;
}

/** Most common value; ties go to the value seen first. */
function mode<T extends string>(values: readonly T[]): T {
  if (values.length === 0) throw new RangeError('mode() needs at least one value');
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: T = values[0] as T;
  for (const v of values) if ((counts.get(v) ?? 0) > (counts.get(best) ?? 0)) best = v;
  return best;
}

function profile(members: readonly Report[]): { category: HazardCategory; object: HazardObject; zoneId: string | null } {
  const chrono = [...members].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const zoned = chrono.find((r) => r.zoneId);
  return {
    category: mode(chrono.map((r) => r.analysis.category)),
    object: mode(chrono.map((r) => r.analysis.object)),
    zoneId: zoned?.zoneId ?? null,
  };
}

/**
 * Put a new report into the right risk story, or start a new one.
 * Pure and idempotent: calling it again with the same report is a no-op.
 */
export function assignReport(input: AssignInput): AssignOutput {
  const { site, report, clusters, reportsById, now, adjudicated = {} } = input;
  if (!report.analysis.isHazard) return { event: { kind: 'not_a_hazard' }, cluster: null };

  const existing = clusters.find((c) => c.reportIds.includes(report.id));
  if (existing) return { event: { kind: 'already_assigned', clusterId: existing.id }, cluster: null };

  let best: { cluster: RiskCluster; link: LinkResult } | null = null;
  const pending: string[] = [];
  for (const cluster of clusters) {
    if (!isCandidate(cluster, report, now)) continue;
    let top: LinkResult | null = null;
    for (const member of membersOf(cluster, reportsById)) {
      const link = linkReports(report, member, cluster.status === 'resolved' && cluster.closedAt ? { anchor: cluster.closedAt } : {});
      if (!top || link.score > top.score) top = link;
    }
    if (!top) continue;
    const accepted =
      top.decision === 'link' || (top.decision === 'adjudicate' && adjudicated[cluster.id] === true);
    if (top.decision === 'adjudicate' && adjudicated[cluster.id] === undefined) pending.push(cluster.id);
    if (accepted && (!best || top.score > best.link.score)) best = { cluster, link: top };
  }

  // Ask the AI about borderline matches before deciding, unless a clear match exists.
  if (!best && pending.length > 0) {
    return { event: { kind: 'needs_adjudication', clusterIds: pending }, cluster: null };
  }

  if (!best) {
    const risk = assessRisk(site, [report], now);
    const cluster: RiskCluster = {
      id: `rc-${report.id}`,
      siteId: report.siteId,
      zoneId: report.zoneId,
      category: report.analysis.category,
      object: report.analysis.object,
      reportIds: [report.id],
      status: 'open',
      firstSeen: report.createdAt,
      lastSeen: report.createdAt,
      fixIssueKey: null,
      closedAt: null,
      dismissReason: null,
      recurred: false,
      scoringSince: null,
      risk,
    };
    return { event: { kind: 'created', clusterId: cluster.id, level: risk.level }, cluster };
  }

  const prev = best.cluster;
  const members = [...membersOf(prev, reportsById), report];
  const recurred = prev.status === 'resolved';
  const scoringSince = recurred ? prev.closedAt : prev.scoringSince;
  const risk = assessRisk(site, scoredMembers(members, scoringSince), now, { recurred: recurred || prev.recurred });

  let status = prev.status;
  let reopened = false;
  if (recurred) {
    status = 'open';
    reopened = true;
  } else if (prev.status === 'dismissed' && risk.level === 'high') {
    status = 'open';
    reopened = true;
  }

  const p = profile(members);
  const cluster: RiskCluster = {
    ...prev,
    ...p,
    reportIds: [...prev.reportIds, report.id],
    status,
    firstSeen: prev.firstSeen < report.createdAt ? prev.firstSeen : report.createdAt,
    lastSeen: prev.lastSeen > report.createdAt ? prev.lastSeen : report.createdAt,
    fixIssueKey: reopened ? null : prev.fixIssueKey,
    closedAt: reopened ? null : prev.closedAt,
    dismissReason: reopened ? null : prev.dismissReason,
    recurred: prev.recurred || recurred,
    scoringSince,
    risk,
  };
  return {
    event: {
      kind: 'joined',
      clusterId: cluster.id,
      link: best.link,
      previousLevel: prev.risk.level,
      level: risk.level,
      escalated: LEVEL_RANK[risk.level] > LEVEL_RANK[prev.risk.level],
      recurred,
      reopened,
    },
    cluster,
  };
}

export class TransitionError extends Error {
  override name = 'TransitionError';
}

/** A fix task was created for this risk story. */
export function startFix(cluster: RiskCluster, fixIssueKey: string): RiskCluster {
  if (cluster.status === 'resolved' || cluster.status === 'dismissed') {
    throw new TransitionError(`Can't start a fix on a ${cluster.status} risk.`);
  }
  if (!fixIssueKey.trim()) throw new TransitionError('A fix task key is required.');
  return { ...cluster, status: 'fixing', fixIssueKey };
}

/** The fix task disappeared (deleted in Jira): back to open so someone can act. */
export function abandonFix(cluster: RiskCluster): RiskCluster {
  if (cluster.status !== 'fixing') return cluster;
  return { ...cluster, status: 'open', fixIssueKey: null };
}

/**
 * Recompute everything derived from a story's reports (after one was
 * removed): profile, first/last seen and risk.
 */
export function rebuildCluster(site: Site, cluster: RiskCluster, reportsById: ReadonlyMap<string, Report>, now: Date): RiskCluster {
  const members = membersOf(cluster, reportsById);
  if (members.length === 0) return reassess(site, cluster, reportsById, now);
  const p = profile(members);
  const times = members.map((r) => r.createdAt).sort();
  return reassess(site, { ...cluster, ...p, firstSeen: times[0]!, lastSeen: times[times.length - 1]! }, reportsById, now);
}

/** The fix task was completed. */
export function resolveCluster(cluster: RiskCluster, now: Date): RiskCluster {
  if (cluster.status === 'resolved') return cluster;
  if (cluster.status === 'dismissed') throw new TransitionError("Can't resolve a dismissed risk.");
  return { ...cluster, status: 'resolved', closedAt: now.toISOString() };
}

/** A safety lead decided this is not a hazard. A reason is mandatory for the audit trail. */
export function dismissCluster(cluster: RiskCluster, reason: string, now: Date): RiskCluster {
  const why = reason.trim();
  if (why.length < 3) throw new TransitionError('Say why this is not a hazard.');
  if (cluster.status === 'resolved') throw new TransitionError("Can't dismiss a resolved risk.");
  return { ...cluster, status: 'dismissed', dismissReason: why.slice(0, 500), closedAt: now.toISOString() };
}

/** Undo a dismissal. */
export function reopenCluster(cluster: RiskCluster): RiskCluster {
  if (cluster.status !== 'dismissed') throw new TransitionError('Only dismissed risks can be reopened.');
  return { ...cluster, status: 'open', dismissReason: null, closedAt: null };
}

/** Recompute the score as time passes (old reports weigh less). */
export function reassess(
  site: Site,
  cluster: RiskCluster,
  reportsById: ReadonlyMap<string, Report>,
  now: Date,
): RiskCluster {
  const members = scoredMembers(membersOf(cluster, reportsById), cluster.scoringSince);
  const risk = assessRisk(site, members, now, { recurred: cluster.recurred });
  return { ...cluster, risk };
}
