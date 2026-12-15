import { RECUR_WINDOW_DAYS, assignReport, type AssignEvent } from '../../core/clustering';
import { LINK_WINDOW_DAYS, linkReports } from '../../core/linking';
import { resolveZone } from '../../core/site';
import type { HazardAnalysis, Report, RiskCluster, Site } from '../../core/types';
import { adjudicate } from '../ai/adjudicate';
import { analyzeReport, fallbackAnalysis, type AnalysisSource } from '../ai/analysis';
import { reporterKey } from '../intake/submission';
import type { LlmPort } from '../ai/llm';
import { ConflictError, type Repo, type ReportRecord } from '../db/repo';
import type { IssueSnapshot, JiraPort } from '../jira/port';

export interface PipelineDeps {
  repo: Repo;
  llm: LlmPort;
  jira: JiraPort;
  now: () => Date;
  /**
   * Returns false when the daily AI budget is used up. Reports are still filed
   * and classified offline; they just skip the model.
   */
  allowLlm?: (calls: number, siteId: string) => Promise<boolean>;
}

export type ProcessOutcome =
  | { kind: 'ignored'; reason: 'issue_not_found' | 'not_a_safety_project' | 'not_a_report' }
  | { kind: 'already_processed'; clusterId: string | null }
  | {
      kind: 'processed';
      reportId: string;
      event: AssignEvent;
      cluster: RiskCluster | null;
      analysisSource: AnalysisSource;
      analysisError?: string;
    };

const MAX_CONFLICT_RETRIES = 3;
/** At most this many borderline "same hazard?" AI checks per report. */
export const MAX_ADJUDICATIONS = 3;
export const FIX_TASK_LABEL = 'near-miss-fix';
/** Longest report text we keep (the AI sees at most 2,000 characters). */
export const MAX_STORED_TEXT = 20_000;

export class BudgetExceededError extends Error {
  override name = 'BudgetExceededError';
}

/** Count every model call against the site's and the install's daily AI budget. */
function budgeted(deps: PipelineDeps, siteId: string): LlmPort {
  const { allowLlm, llm } = deps;
  if (!allowLlm) return llm;
  return {
    async chat(prompt) {
      if (!(await allowLlm(1, siteId))) throw new BudgetExceededError('daily AI budget reached');
      return llm.chat(prompt);
    },
  };
}

/** Fix tasks we create live in the same project; never treat them as reports. */
function isFixTask(issue: IssueSnapshot): boolean {
  return issue.labels.includes(FIX_TASK_LABEL);
}

/**
 * Analyze one report issue and place it in a risk story. Idempotent: safe to
 * run again for the same issue (queue retries, duplicate events).
 *
 * Trust model: QR reports are described by the record the intake (or demo
 * seeder) saved in our own database. The Jira issue property is only a copy
 * for people reading the issue; anyone who can edit issues can write it, so it
 * is never used to decide who reported, when, or what.
 */
export async function processReport(deps: PipelineDeps, issueId: string): Promise<ProcessOutcome> {
  const { repo, llm, jira } = deps;

  const existing = await repo.getReport(issueId);
  if (existing?.status === 'analyzed' && existing.clusterId !== null) {
    return { kind: 'already_processed', clusterId: existing.clusterId };
  }
  if (existing?.status === 'analyzed' && !existing.report.analysis.isHazard) {
    return { kind: 'already_processed', clusterId: null };
  }

  const issue = await jira.getIssue(issueId);
  if (!issue) return { kind: 'ignored', reason: 'issue_not_found' };
  if (isFixTask(issue)) return { kind: 'ignored', reason: 'not_a_report' };

  const trusted = existing && existing.channel === 'qr' ? existing : null;
  const siteRec = trusted ? await repo.getSite(trusted.report.siteId) : await repo.getSiteByProject(issue.projectKey);
  if (!siteRec || siteRec.projectKey !== issue.projectKey) return { kind: 'ignored', reason: 'not_a_safety_project' };
  const site = siteRec.site;

  const text = (trusted ? trusted.originalText : [issue.summary, issue.descriptionText].filter(Boolean).join('\n')).trim();
  const hazardHint = trusted?.hazardHint ?? null;
  const pickedZone = trusted?.report.zoneId ? site.zones.find((z) => z.id === trusted.report.zoneId) ?? null : null;
  const hasPhoto = (trusted?.report.hasPhoto ?? false) || issue.attachmentCount > 0;

  // A retry after a crash between analysis and clustering reuses the saved analysis.
  let analysis: HazardAnalysis;
  let source: AnalysisSource;
  let analysisError: string | undefined;
  if (existing?.status === 'analyzed' && existing.analysisSource) {
    analysis = existing.report.analysis;
    source = existing.analysisSource;
  } else {
    const out = await analyzeReport(budgeted(deps, site.id), { text, hazardHint, zoneName: pickedZone?.name ?? null, hasPhoto });
    analysis = out.analysis;
    source = out.source;
    analysisError = out.error;
  }

  // Zone: what the worker scanned/picked wins; otherwise read it from the text.
  const zone = pickedZone ?? resolveZone(site, `${analysis.locationMention} ${text}`);

  const report: Report = {
    id: issue.id,
    siteId: site.id,
    zoneId: zone?.id ?? null,
    createdAt: trusted ? trusted.report.createdAt : new Date(issue.created).toISOString(),
    // Signed-in reporters: a per-site hash of the account id, so no Atlassian account id is stored.
    reporterRef: trusted ? trusted.report.reporterRef : `user:${reporterKey(issue.reporterAccountId, siteRec.intakeToken) ?? issue.id}`,
    anonymous: trusted?.report.anonymous ?? false,
    hasPhoto,
    analysis,
  };

  const record: ReportRecord = {
    report,
    issueKey: issue.key,
    channel: trusted ? 'qr' : 'portal',
    trackingCode: trusted?.trackingCode ?? null,
    originalText: text.slice(0, MAX_STORED_TEXT),
    hazardHint,
    analysisSource: source,
    status: 'analyzed',
    clusterId: null,
  };
  await repo.saveReport(record);

  const extra = analysisError ? { analysisError } : {};
  if (!analysis.isHazard) {
    return { kind: 'processed', reportId: report.id, event: { kind: 'not_a_hazard' }, cluster: null, analysisSource: source, ...extra };
  }

  for (let attempt = 0; ; attempt++) {
    try {
      const result = await placeInCluster(deps, site, report);
      // A retry after a crash finds the report already placed: keep that link.
      const clusterId = result.cluster?.id ?? (result.event.kind === 'already_assigned' ? result.event.clusterId : null);
      await repo.saveReport({ ...record, clusterId });
      return { kind: 'processed', reportId: report.id, event: result.event, cluster: result.cluster, analysisSource: source, ...extra };
    } catch (err) {
      if (err instanceof ConflictError && attempt < MAX_CONFLICT_RETRIES) continue;
      throw err;
    }
  }
}

async function placeInCluster(deps: PipelineDeps, site: Site, report: Report): Promise<{ event: AssignEvent; cluster: RiskCluster | null }> {
  const { repo } = deps;
  const now = deps.now();
  const since = new Date(now.getTime() - RECUR_WINDOW_DAYS * 86_400_000).toISOString();
  // Only stories that could possibly link: same zone (or unknown zone) and
  // seen within the linking window. Keeps each report's work small on big sites
  // and stops a zone-less report from bridging two different zones.
  const windowStart = new Date(new Date(report.createdAt).getTime() - LINK_WINDOW_DAYS * 86_400_000).toISOString();
  const stored = (await repo.listCandidateClusters(site.id, since, windowStart)).filter(
    ({ cluster: c }) => report.zoneId === null || c.zoneId === null || c.zoneId === report.zoneId,
  );
  const versions = new Map(stored.map((s) => [s.cluster.id, s.version] as const));
  const clusters = stored.map((s) => s.cluster);

  const memberIds = [...new Set(clusters.flatMap((c) => c.reportIds))];
  const reportsById = new Map<string, Report>((await repo.getReports(memberIds)).map((r) => [r.report.id, r.report] as const));
  reportsById.set(report.id, report);

  const adjudicated: Record<string, boolean> = {};
  let out = assignReport({ site, report, clusters, reportsById, now, adjudicated });
  if (out.event.kind === 'needs_adjudication') {
    // Ask about the closest matches first (then the most serious); the rest stay separate
    // (a missed link is safer than a wrong one, and this bounds AI cost). Ranking by danger
    // alone asked about the wrong risks: oil by the stairs was never compared with the oil
    // risk because an open hole and a scaffold on the same floor scored higher.
    const closeness = (c: RiskCluster) =>
      Math.max(
        0,
        ...c.reportIds
          .map((id) => reportsById.get(id))
          .filter((r): r is Report => !!r)
          .map((m) => linkReports(report, m, c.status === 'resolved' && c.closedAt ? { anchor: c.closedAt } : {}).score),
      );
    const ranked = out.event.clusterIds
      .map((id) => clusters.find((c) => c.id === id)!)
      .map((c) => ({ c, close: closeness(c) }))
      .sort((a, b) => b.close - a.close || b.c.risk.score - a.c.risk.score)
      .map((x) => x.c);
    const toAsk = ranked.slice(0, MAX_ADJUDICATIONS);
    for (const cluster of ranked) adjudicated[cluster.id] = false;
    const ai = budgeted(deps, site.id);
    for (const cluster of toAsk) {
      const members = cluster.reportIds.map((id) => reportsById.get(id)).filter((r): r is Report => !!r);
      adjudicated[cluster.id] = await adjudicate(ai, report, members); // false on any failure, including budget
    }
    out = assignReport({ site, report, clusters, reportsById, now, adjudicated });
  }

  const { event, cluster } = out;
  if (!cluster) return { event, cluster: null };

  await repo.saveCluster(cluster, versions.get(cluster.id) ?? 0);
  // History is helpful but must never break or undo the placement itself.
  await recordEvents(deps, event, cluster, report, now).catch(() => undefined);
  return { event, cluster };
}

async function recordEvents(deps: PipelineDeps, event: AssignEvent, cluster: RiskCluster, report: Report, now: Date) {
  const at = now.toISOString();
  const base = { clusterId: cluster.id, actor: 'system', at } as const;
  if (event.kind === 'created') {
    await deps.repo.addEvent({ ...base, kind: 'created', detail: { reportId: report.id, level: event.level, score: cluster.risk.score } });
  } else if (event.kind === 'joined') {
    await deps.repo.addEvent({
      ...base,
      kind: 'joined',
      detail: { reportId: report.id, linkScore: event.link.score, reasons: event.link.reasons, score: cluster.risk.score },
    });
    if (event.recurred) await deps.repo.addEvent({ ...base, kind: 'recurred', detail: { reportId: report.id } });
    else if (event.reopened) await deps.repo.addEvent({ ...base, kind: 'reopened', detail: { reportId: report.id, reason: 'reached high' } });
    if (event.escalated) {
      await deps.repo.addEvent({ ...base, kind: 'escalated', detail: { from: event.previousLevel, to: event.level } });
    }
  }
}
