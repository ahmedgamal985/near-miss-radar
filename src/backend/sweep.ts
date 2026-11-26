import { reassess } from '../core/clustering';
import type { Report } from '../core/types';
import { ConflictError, type Repo } from './db/repo';

/**
 * Hourly: re-score open risks so old reports fade. Skips anything changed
 * concurrently (the pipeline will have re-scored it already).
 */
export async function reassessAll(repo: Repo, now: Date): Promise<{ checked: number; updated: number }> {
  let checked = 0;
  let updated = 0;
  for (const s of await repo.listSites()) {
    const open = await repo.listClusters(s.site.id, { limit: 500 });
    if (open.length === 0) continue;
    const ids = [...new Set(open.flatMap((c) => c.cluster.reportIds))];
    const byId = new Map<string, Report>((await repo.getReports(ids)).map((r) => [r.report.id, r.report] as const));
    for (const { cluster, version } of open) {
      checked++;
      const next = reassess(s.site, cluster, byId, now);
      if (next.risk.score === cluster.risk.score && next.risk.level === cluster.risk.level) continue;
      try {
        await repo.saveCluster(next, version);
        updated++;
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
      }
    }
  }
  return { checked, updated };
}

/** Keep reports for a year after their risk is closed (privacy by default). */
export const RETENTION_DAYS = 365;
export async function purgeOldReports(repo: Repo, now: Date): Promise<number> {
  return repo.purgeBefore(new Date(now.getTime() - RETENTION_DAYS * 86_400_000).toISOString());
}

/** Reports stuck in "pending" (e.g. the queue gave up) go back into the queue. */
export async function requeuePending(
  repo: Repo,
  enqueue: (issueId: string, siteId: string) => Promise<void>,
  now: Date,
): Promise<number> {
  const stuck = await repo.listPendingReports(new Date(now.getTime() - 15 * 60_000).toISOString(), 100);
  for (const r of stuck) await enqueue(r.report.id, r.report.siteId);
  return stuck.length;
}

/** Every few minutes: close risks whose fix task is Done with a photo. */
export async function syncFixingRisks(
  deps: import('./actions/riskActions').ActionDeps,
): Promise<{ checked: number; resolved: number }> {
  const { syncFixTask } = await import('./actions/riskActions');
  let checked = 0;
  let resolved = 0;
  for (const s of await deps.repo.listSites()) {
    for (const { cluster } of await deps.repo.listClusters(s.site.id, { limit: 500 })) {
      if (cluster.status !== 'fixing') continue;
      checked++;
      try {
        if ((await syncFixTask(deps, cluster.id)) === 'resolved') resolved++;
      } catch {
        // One unreadable task must not stop the sweep.
      }
    }
  }
  return { checked, resolved };
}

/** Plain-text summary of the top risks, for the Rovo agent. */
export async function topRisksText(
  repo: Repo,
  siteNameFilter: string,
  now: Date,
  canSee: (projectKey: string) => Promise<boolean>,
): Promise<string> {
  const { buildRadar } = await import('./views');
  const q = siteNameFilter.trim().toLowerCase();
  const all = await repo.listSites();
  const sites: typeof all = [];
  for (const s of all) {
    if (q && !s.site.name.toLowerCase().includes(q)) continue;
    // Only sites whose Jira space this user can browse.
    if (await canSee(s.projectKey)) sites.push(s);
  }
  if (sites.length === 0) return q ? `No site you can access matches "${siteNameFilter}".` : 'No sites you can access are set up yet.';
  const lines: string[] = [];
  for (const s of sites) {
    const radar = await buildRadar(repo, s.site.id, now);
    if (!radar) continue;
    lines.push(`Site: ${radar.site.name} (${radar.kpis.openHigh} high, ${radar.kpis.openRising} rising, ${radar.kpis.reports7d} reports in 7 days)`);
    for (const r of radar.risks.slice(0, 5)) {
      lines.push(
        `- [${r.levelLabel} ${r.score}/100] ${r.title}. ${r.reportCount} reports from ${r.reporterCount} people. ` +
          `Status: ${r.status}${r.fixIssueKey ? ` (fix ${r.fixIssueKey})` : ''}. Recommended: ${r.recommendation}`,
      );
    }
    if (radar.risks.length === 0) lines.push('- No open risks.');
  }
  return lines.join('\n');
}
