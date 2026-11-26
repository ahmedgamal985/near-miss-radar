import {
  TransitionError,
  abandonFix,
  dismissCluster,
  rebuildCluster,
  reopenCluster,
  resolveCluster,
  startFix,
} from '../../core/clustering';
import { recommendedAction, riskTitle, zoneName } from '../../core/recommend';
import type { RiskCluster } from '../../core/types';
import { ConflictError, type Repo, type ReportRecord } from '../db/repo';
import type { IssueSnapshot, JiraPort } from '../jira/port';
import { FIX_TASK_LABEL } from '../pipeline/processReport';

export interface ActionDeps {
  repo: Repo;
  jira: JiraPort;
  now: () => Date;
}

export class NotFoundError extends Error {
  override name = 'NotFoundError';
}

export const FIX_ISSUE_TYPE = 'Task';
export const HIGH_RISK_LABEL = 'near-miss-high';

async function load(repo: Repo, clusterId: string) {
  const stored = await repo.getCluster(clusterId);
  if (!stored) throw new NotFoundError('That risk no longer exists.');
  const site = await repo.getSite(stored.cluster.siteId);
  if (!site) throw new NotFoundError('The site for this risk was removed.');
  return { stored, site };
}

function fixDescription(site: import('../../core/types').Site, cluster: RiskCluster, reports: ReportRecord[]): string {
  const lines = [
    `Risk score ${cluster.risk.score}/100 (${cluster.risk.level}) at ${zoneName(site, cluster.zoneId)}, ${site.name}.`,
    '',
    `Recommended action: ${recommendedAction(cluster)}`,
    '',
    'Why this was flagged:',
    ...cluster.risk.factors.map((f) => `- ${f.label}`),
    '',
    'Linked near-miss reports:',
    ...reports.map((r) => `- ${r.issueKey}: ${r.report.analysis.summary}`),
    '',
    'Attach a photo of the completed fix before moving this task to Done.',
  ];
  return lines.join('\n');
}

/**
 * Create the fix task for a risk story (or return the existing one).
 * Safe to call twice: the second call returns the same task.
 */
export async function startFixForCluster(deps: ActionDeps, clusterId: string, actor: string, assigneeAccountId?: string): Promise<{ fixIssueKey: string }> {
  const { repo, jira } = deps;
  const { stored, site } = await load(repo, clusterId);
  const cluster = stored.cluster;
  if (cluster.fixIssueKey && cluster.status === 'fixing') return { fixIssueKey: cluster.fixIssueKey };
  if (cluster.status === 'resolved' || cluster.status === 'dismissed') {
    throw new TransitionError(`This risk is already ${cluster.status}.`);
  }

  const reports = await repo.getReports(cluster.reportIds);
  const created = await jira.createIssue({
    projectKey: site.projectKey,
    issueTypeName: FIX_ISSUE_TYPE,
    summary: `Fix: ${riskTitle(site.site, cluster)}`.slice(0, 250),
    descriptionText: fixDescription(site.site, cluster, reports),
    labels: [FIX_TASK_LABEL],
    relatesTo: reports.map((r) => r.issueKey),
    ...(assigneeAccountId ? { assigneeAccountId } : {}),
  });

  // Link the task, re-reading on conflicts (a report may have joined meanwhile).
  let fixIssueKey = created.key;
  for (let attempt = 0; ; attempt++) {
    const current = attempt === 0 ? stored : await repo.getCluster(clusterId);
    if (!current) throw new NotFoundError('That risk no longer exists.');
    if (current.cluster.status === 'fixing' && current.cluster.fixIssueKey) {
      // Someone else started a fix at the same moment: keep theirs, mark ours as a duplicate.
      fixIssueKey = current.cluster.fixIssueKey;
      await jira.addInternalComment(created.key, `Duplicate of ${fixIssueKey}. You can close this task.`).catch(() => undefined);
      return { fixIssueKey };
    }
    try {
      await repo.saveCluster(startFix(current.cluster, created.key), current.version);
      break;
    } catch (err) {
      if (!(err instanceof ConflictError) || attempt >= 3) throw err;
    }
  }
  await repo.addEvent({ clusterId, kind: 'fix_started', actor, detail: { fixIssueKey }, at: deps.now().toISOString() }).catch(() => undefined);
  // Notes on the reports are helpful, not essential: never fail the action on them.
  await Promise.allSettled(
    reports.map((r) => jira.addInternalComment(r.issueKey, `Near-Miss Radar linked this report to a risk. Fix task: ${fixIssueKey}.`)),
  );
  return { fixIssueKey };
}

export function thankYouMessage(zone: string): string {
  return (
    `Good news: the hazard you reported at ${zone} has been fixed. ` +
    'Your report may have saved a coworker from getting hurt. Thank you for speaking up.'
  );
}

/**
 * Called when an issue changes. If it's one of our fix tasks and it reached
 * Done, resolve the risk and thank everyone who reported it.
 */
export const NEEDS_PHOTO_NOTE =
  'Near-Miss Radar: this fix task is Done but has no photo of the completed fix, so the risk stays open. Attach a photo to close it.';

export async function onIssueUpdated(deps: ActionDeps, issue: IssueSnapshot): Promise<'resolved' | 'needs_photo' | 'ignored'> {
  if (!issue.labels.includes(FIX_TASK_LABEL) || issue.statusCategory !== 'done') return 'ignored';
  const { repo, jira } = deps;
  const stored = await repo.getClusterByFixIssue(issue.key);
  if (!stored || stored.cluster.status !== 'fixing') return 'ignored';
  const site = await repo.getSite(stored.cluster.siteId);
  if (!site) return 'ignored';

  // Second line of defence behind the workflow validator (which an admin has to
  // add to the workflow): no photo of the fix, no resolution.
  if (issue.attachmentCount === 0) {
    await jira.addInternalComment(issue.key, NEEDS_PHOTO_NOTE);
    return 'needs_photo';
  }

  const now = deps.now();
  const resolved = resolveCluster(stored.cluster, now);
  try {
    await repo.saveCluster(resolved, stored.version);
  } catch (err) {
    if (err instanceof ConflictError) return 'ignored'; // another delivery already resolved it
    throw err;
  }
  await repo.addEvent({
    clusterId: resolved.id,
    kind: 'resolved',
    actor: 'system',
    detail: { fixIssueKey: issue.key, photoAttached: issue.attachmentCount > 0 },
    at: now.toISOString(),
  });

  const message = thankYouMessage(zoneName(site.site, resolved.zoneId));
  const since = stored.cluster.scoringSince; // after a recurrence, thank only the new reporters
  const reports = (await repo.getReports(resolved.reportIds)).filter((r) => !since || r.report.createdAt > since);
  for (const r of reports) {
    // Portal reporters get a reply on their request. Anonymous QR reporters
    // see the same message on the status page with their tracking code.
    // One failed reply must not stop everyone else from being thanked.
    try {
      if (r.channel === 'portal' && !r.report.anonymous) await jira.addPublicReply(r.issueKey, message);
      else await jira.addInternalComment(r.issueKey, `Fixed via ${issue.key}. The reporter sees this on their tracking page.`);
    } catch {
      /* keep going */
    }
  }
  return 'resolved';
}

/**
 * Look at a risk's fix task directly and resolve the risk if the task is Done
 * with a photo. Covers cases where Jira sends no event (e.g. attaching a file).
 */
export async function syncFixTask(deps: ActionDeps, clusterId: string): Promise<'resolved' | 'needs_photo' | 'ignored'> {
  const stored = await deps.repo.getCluster(clusterId);
  if (!stored || stored.cluster.status !== 'fixing' || !stored.cluster.fixIssueKey) return 'ignored';
  const issue = await deps.jira.getIssue(stored.cluster.fixIssueKey);
  if (!issue) {
    // The fix task was deleted: put the risk back in front of the safety lead.
    await reopenAbandonedFix(deps, stored.cluster.id);
    return 'ignored';
  }
  if (issue.statusCategory !== 'done') return 'ignored';
  if (issue.attachmentCount === 0) return 'needs_photo'; // already told the team when it moved to Done
  return onIssueUpdated(deps, issue);
}

async function reopenAbandonedFix(deps: ActionDeps, clusterId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = await deps.repo.getCluster(clusterId);
    if (!stored || stored.cluster.status !== 'fixing') return;
    try {
      await deps.repo.saveCluster(abandonFix(stored.cluster), stored.version);
      await deps.repo
        .addEvent({ clusterId, kind: 'reopened', actor: 'system', detail: { reason: 'fix task deleted' }, at: deps.now().toISOString() })
        .catch(() => undefined);
      return;
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
    }
  }
}

/**
 * An issue was deleted in Jira. If it was a report, forget it and take it out
 * of its risk story (deleting the story if nothing is left). If it was a fix
 * task, the risk goes back to open.
 */
export async function onIssueDeleted(deps: ActionDeps, issueId: string, issueKey?: string): Promise<'removed' | 'fix_reopened' | 'ignored'> {
  const rec = await deps.repo.getReport(issueId);
  if (!rec) {
    const fixFor = issueKey ? await deps.repo.getClusterByFixIssue(issueKey) : null;
    if (!fixFor) return 'ignored';
    await reopenAbandonedFix(deps, fixFor.cluster.id);
    return 'fix_reopened';
  }
  if (rec.clusterId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const stored = await deps.repo.getCluster(rec.clusterId);
      if (!stored) break;
      const remaining = stored.cluster.reportIds.filter((id) => id !== issueId);
      try {
        if (remaining.length === 0) {
          await deps.repo.deleteCluster(stored.cluster.id);
        } else {
          const site = await deps.repo.getSite(stored.cluster.siteId);
          const others = await deps.repo.getReports(remaining);
          const byId = new Map(others.map((r) => [r.report.id, r.report] as const));
          let next = { ...stored.cluster, reportIds: remaining };
          if (site) next = rebuildCluster(site.site, next, byId, deps.now());
          await deps.repo.saveCluster(next, stored.version);
        }
        break;
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
      }
    }
  }
  // Always forget the report itself, even if its story could not be updated.
  await deps.repo.deleteReport(issueId);
  return 'removed';
}

export async function dismissRisk(deps: ActionDeps, clusterId: string, reason: string, actor: string): Promise<RiskCluster> {
  const { stored } = await load(deps.repo, clusterId);
  const dismissed = dismissCluster(stored.cluster, reason, deps.now());
  await deps.repo.saveCluster(dismissed, stored.version);
  await deps.repo.addEvent({ clusterId, kind: 'dismissed', actor, detail: { reason: dismissed.dismissReason }, at: deps.now().toISOString() });
  return dismissed;
}

export async function reopenRisk(deps: ActionDeps, clusterId: string, actor: string): Promise<RiskCluster> {
  const { stored } = await load(deps.repo, clusterId);
  const reopened = reopenCluster(stored.cluster);
  await deps.repo.saveCluster(reopened, stored.version);
  await deps.repo.addEvent({ clusterId, kind: 'reopened', actor, detail: { reason: 'manual' }, at: deps.now().toISOString() });
  return reopened;
}
