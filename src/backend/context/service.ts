import type { Repo } from '../db/repo';
import { riskTitle } from '../../core/recommend';
import {
  GraphUnavailableError,
  buildRiskContext,
  contextText,
  fetchGraphSnapshot,
  unavailableContext,
  type KnownItems,
  type RiskContextView,
  type TwgPort,
} from './riskContext';

/** The Confluence page that lists a site's safety procedures (one per site). */
export interface ProceduresPage {
  pageId: string;
  title: string;
}
export interface ProceduresStore {
  get(siteId: string): Promise<ProceduresPage | null>;
  set(siteId: string, page: ProceduresPage | null): Promise<void>;
}

export interface ContextDeps {
  repo: Repo;
  graph: () => Promise<TwgPort>;
  procedures: ProceduresStore;
  log(message: string, data?: Record<string, unknown>): void;
}

const UNAVAILABLE =
  "Teamwork Graph isn't available for this site yet. An org admin may need to approve the app's Teamwork Graph access (Atlassian Administration > Connected apps).";

/** Context for one risk. Never throws for graph problems: the story must still load. */
export async function riskContextFor(deps: ContextDeps, clusterId: string): Promise<{ title: string; view: RiskContextView } | null> {
  const stored = await deps.repo.getCluster(clusterId);
  if (!stored) return null;
  const c = stored.cluster;
  const rec = await deps.repo.getSite(c.siteId);
  if (!rec) return null;
  const title = riskTitle(rec.site, c);
  try {
    const [reports, page] = await Promise.all([deps.repo.getReports(c.reportIds), deps.procedures.get(c.siteId)]);
    const snap = await fetchGraphSnapshot(await deps.graph(), rec.projectKey, page?.pageId ?? null);

    const items = [...snap.siteItems, ...snap.teamSpaces.flatMap((s) => s.items)];
    const ids = items.map((i) => i.issueId).filter((id): id is string => !!id);
    const known: KnownItems = { reportClusters: new Map(), fixTasks: new Map() };
    for (const r of ids.length ? await deps.repo.getReports(ids) : []) known.reportClusters.set(r.report.id, r.clusterId);
    for (const it of items) {
      if (!/^fix\b/i.test(it.summary)) continue;
      const fix = await deps.repo.getClusterByFixIssue(it.key);
      if (fix) known.fixTasks.set(it.key, fix.cluster);
    }
    const view = buildRiskContext(snap, rec.site, c, new Set(reports.map((r) => r.issueKey)), known);
    return { title, view };
  } catch (err) {
    deps.log('teamwork graph context failed', { clusterId, error: err instanceof Error ? err.message.slice(0, 300) : String(err) });
    return { title, view: unavailableContext(err instanceof GraphUnavailableError ? UNAVAILABLE : "Couldn't load context from Teamwork Graph. Try again in a moment.") };
  }
}

export async function riskContextText(deps: ContextDeps, clusterId: string): Promise<string> {
  const out = await riskContextFor(deps, clusterId);
  return out ? contextText(out.title, out.view) : 'That risk is no longer available.';
}

/** Page id from a Confluence page link (".../pages/123456/Title" or "?pageId=123456") or a bare id. */
export function parsePageId(input: string): string | null {
  const s = input.trim();
  if (/^\d{1,20}$/.test(s)) return s;
  const m = s.match(/\/pages\/(?:edit-v2\/)?(\d{1,20})(?:[/?#]|$)/) ?? s.match(/[?&]pageId=(\d{1,20})/);
  return m ? m[1]! : null;
}
