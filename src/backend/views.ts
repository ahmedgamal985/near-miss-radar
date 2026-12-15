import { CATEGORY_LABEL, LEVEL_LABEL, objectLabel, recommendedAction, riskTitle, zoneName } from '../core/recommend';
import { shiftKey } from '../core/site';
import type { RiskCluster, RiskFactor, RiskLevel, Site } from '../core/types';
import type { ClusterEvent, Repo, ReportRecord } from './db/repo';

const DAY = 86_400_000;
const LEVEL_RANK: Record<RiskLevel, number> = { watch: 0, rising: 1, high: 2 };

export interface RiskCard {
  id: string;
  title: string;
  zoneId: string | null;
  zoneName: string;
  category: string;
  object: string;
  level: RiskLevel;
  levelLabel: string;
  score: number;
  status: RiskCluster['status'];
  reportCount: number;
  reporterCount: number;
  shiftCount: number;
  languages: string[];
  firstSeen: string;
  lastSeen: string;
  recurred: boolean;
  fixIssueKey: string | null;
  recommendation: string;
  factors: RiskFactor[];
}

export interface RadarView {
  site: { id: string; name: string; isDemo: boolean; zones: Array<{ id: string; name: string }> };
  kpis: { openHigh: number; openRising: number; openWatch: number; reports7d: number; fixed30d: number; medianHoursToFix: number | null };
  zones: Array<{ id: string; name: string; plan: { x: number; y: number } | null; level: RiskLevel | null; openRisks: number; reports7d: number }>;
  risks: RiskCard[];
  /** Fixed in the last 30 days, newest first, so their before-and-after stays one click away. */
  recentlyFixed: Array<RiskCard & { closedAt: string }>;
  /** Reports that arrived but are still being read by the AI, so the radar can say so instead of looking empty. */
  analysing: number;
  generatedAt: string;
}

function card(site: Site, c: RiskCluster, reports: ReportRecord[]): RiskCard {
  const mine = reports.filter((r) => c.reportIds.includes(r.report.id));
  const languages = [...new Set(mine.map((r) => r.report.analysis.detectedLanguage).filter((l) => l && l !== 'unknown' && l !== 'none'))];
  return {
    id: c.id,
    title: riskTitle(site, c),
    zoneId: c.zoneId,
    zoneName: zoneName(site, c.zoneId),
    category: CATEGORY_LABEL[c.category],
    object: objectLabel(c.object),
    level: c.risk.level,
    levelLabel: LEVEL_LABEL[c.risk.level],
    score: c.risk.score,
    status: c.status,
    reportCount: c.reportIds.length,
    reporterCount: new Set(mine.map((r) => r.report.reporterRef)).size,
    shiftCount: new Set(mine.map((r) => shiftKey(site, r.report.createdAt))).size,
    languages,
    firstSeen: c.firstSeen,
    lastSeen: c.lastSeen,
    recurred: c.recurred,
    fixIssueKey: c.fixIssueKey,
    recommendation: recommendedAction(c),
    factors: c.risk.factors,
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export async function buildRadar(repo: Repo, siteId: string, now: Date): Promise<RadarView | null> {
  const rec = await repo.getSite(siteId);
  if (!rec) return null;
  const site = rec.site;
  const since30 = new Date(now.getTime() - 30 * DAY).toISOString();
  // Open risks and recently closed ones are fetched separately, so years of
  // history can never push an open risk off the radar.
  const [openStored, closedStored, recent] = await Promise.all([
    repo.listClusters(siteId, { limit: 1000 }),
    repo.listClosedClusters(siteId, since30, 1000),
    repo.listReports(siteId, new Date(now.getTime() - 7 * DAY).toISOString(), 2000),
  ]);
  const open = openStored.map((s) => s.cluster);
  const fixed = closedStored.map((s) => s.cluster).filter((c) => c.status === 'resolved' && c.closedAt);
  const recentFixed = [...fixed].sort((a, b) => b.closedAt!.localeCompare(a.closedAt!)).slice(0, 5);
  const memberIds = [...new Set([...open, ...recentFixed].flatMap((c) => c.reportIds))];
  const members = await repo.getReports(memberIds);
  // For a hazard that came back, time to fix counts from its return.
  const hours = fixed.map((c) => (new Date(c.closedAt!).getTime() - new Date(c.scoringSince ?? c.firstSeen).getTime()) / 3_600_000);
  const med = median(hours);

  const risks = open
    .map((c) => card(site, c, members))
    .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.score - a.score || b.lastSeen.localeCompare(a.lastSeen));

  const zones = site.zones.map((z) => {
    const zr = risks.filter((r) => r.zoneId === z.id);
    const top = zr.reduce<RiskLevel | null>((acc, r) => (acc === null || LEVEL_RANK[r.level] > LEVEL_RANK[acc] ? r.level : acc), null);
    return { id: z.id, name: z.name, plan: z.plan ?? null, level: top, openRisks: zr.length, reports7d: recent.filter((r) => r.report.zoneId === z.id).length };
  });

  return {
    site: { id: site.id, name: site.name, isDemo: rec.isDemo, zones: site.zones.map((z) => ({ id: z.id, name: z.name })) },
    kpis: {
      openHigh: risks.filter((r) => r.level === 'high').length,
      openRising: risks.filter((r) => r.level === 'rising').length,
      openWatch: risks.filter((r) => r.level === 'watch').length,
      reports7d: recent.length,
      fixed30d: fixed.length,
      medianHoursToFix: med === null ? null : Math.round(med * 10) / 10,
    },
    zones,
    risks,
    recentlyFixed: recentFixed.map((c) => ({ ...card(site, c, members), closedAt: c.closedAt! })),
    analysing: recent.filter((r) => r.status === 'pending').length,
    generatedAt: now.toISOString(),
  };
}

export interface StoryReport {
  id: string;
  issueKey: string;
  createdAt: string;
  shift: string;
  zoneName: string;
  summary: string;
  originalText: string;
  language: string;
  anonymous: boolean;
  hasPhoto: boolean;
  severity: number;
  category: string;
  object: string;
  channel: ReportRecord['channel'];
  aiReviewed: boolean;
}

export interface RiskStoryView {
  risk: RiskCard;
  siteName: string;
  dismissReason: string | null;
  closedAt: string | null;
  reports: StoryReport[];
  timeline: Array<{ kind: ClusterEvent['kind']; actor: string; at: string; text: string }>;
}

function shiftLabel(site: Site, iso: string): string {
  const key = shiftKey(site, iso);
  const id = key.split('/')[1];
  return site.shifts.find((s) => s.id === id)?.name ?? 'All day';
}

function eventText(e: ClusterEvent): string {
  const d = e.detail as Record<string, unknown>;
  switch (e.kind) {
    case 'created':
      return 'First report received';
    case 'joined':
      return 'Another report was linked';
    case 'escalated':
      return `Risk went from ${String(d.from)} to ${String(d.to)}`;
    case 'fix_started':
      return `Fix task ${String(d.fixIssueKey)} created`;
    case 'resolved':
      return `Fixed${d.photoAttached ? ', with photo evidence' : ''}`;
    case 'dismissed':
      return `Dismissed: ${String(d.reason)}`;
    case 'reopened':
      return d.reason === 'manual' ? 'Reopened by a safety lead' : 'Reopened automatically: the risk became high';
    case 'recurred':
      return 'Reported again after it was fixed';
  }
}

export async function buildRiskStory(repo: Repo, clusterId: string): Promise<RiskStoryView | null> {
  const stored = await repo.getCluster(clusterId);
  if (!stored) return null;
  const c = stored.cluster;
  const rec = await repo.getSite(c.siteId);
  if (!rec) return null;
  const site = rec.site;
  const [reports, events] = await Promise.all([repo.getReports(c.reportIds), repo.listEvents(c.id)]);
  const chrono = [...reports].sort((a, b) => a.report.createdAt.localeCompare(b.report.createdAt));
  return {
    risk: card(site, c, reports),
    siteName: site.name,
    dismissReason: c.dismissReason,
    closedAt: c.closedAt,
    reports: chrono.map((r) => ({
      id: r.report.id,
      issueKey: r.issueKey,
      createdAt: r.report.createdAt,
      shift: shiftLabel(site, r.report.createdAt),
      zoneName: zoneName(site, r.report.zoneId),
      summary: r.report.analysis.summary,
      originalText: r.originalText,
      language: r.report.analysis.detectedLanguage,
      anonymous: r.report.anonymous,
      hasPhoto: r.report.hasPhoto,
      severity: r.report.analysis.severity,
      category: CATEGORY_LABEL[r.report.analysis.category],
      object: objectLabel(r.report.analysis.object),
      channel: r.channel,
      aiReviewed: r.analysisSource === 'ai',
    })),
    timeline: events.map((e) => ({ kind: e.kind, actor: e.actor, at: e.at, text: eventText(e) })),
  };
}

export interface BriefingView {
  siteName: string;
  date: string;
  watchOutFor: Array<{ title: string; zoneName: string; level: RiskLevel; action: string; status: RiskCluster['status'] }>;
  recentlyFixed: Array<{ title: string; zoneName: string; closedAt: string }>;
}

export async function buildBriefing(repo: Repo, siteId: string, now: Date): Promise<BriefingView | null> {
  const rec = await repo.getSite(siteId);
  if (!rec) return null;
  const site = rec.site;
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const [openStored, closedStored] = await Promise.all([repo.listClusters(siteId, { limit: 1000 }), repo.listClosedClusters(siteId, since, 100)]);
  const clusters = [...openStored, ...closedStored].map((s) => s.cluster);
  const watch = clusters
    .filter((c) => (c.status === 'open' || c.status === 'fixing') && c.risk.level !== 'watch')
    .sort((a, b) => LEVEL_RANK[b.risk.level] - LEVEL_RANK[a.risk.level] || b.risk.score - a.risk.score)
    .slice(0, 8);
  return {
    siteName: site.name,
    date: now.toISOString(),
    watchOutFor: watch.map((c) => ({
      title: riskTitle(site, c),
      zoneName: zoneName(site, c.zoneId),
      level: c.risk.level,
      action: c.status === 'fixing' ? `Keep clear: being fixed. ${recommendedAction(c)}` : recommendedAction(c),
      status: c.status,
    })),
    recentlyFixed: clusters
      .filter((c) => c.status === 'resolved' && c.closedAt && c.closedAt >= since)
      .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))
      .slice(0, 5)
      .map((c) => ({ title: riskTitle(site, c), zoneName: zoneName(site, c.zoneId), closedAt: c.closedAt! })),
  };
}
