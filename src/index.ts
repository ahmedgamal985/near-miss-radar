/**
 * Forge entry points. Each handler is a thin adapter: wiring in, logic out.
 * Handler names must match `handler: index.<name>` in manifest.yml.
 */
import Resolver from '@forge/resolver';
import { onIssueDeleted, onIssueUpdated } from './backend/actions/riskActions';
import { handleIntake, type WebRequest } from './backend/intake/handler';
import { FIX_TASK_LABEL, processReport } from './backend/pipeline/processReport';
import {
  allowIntake,
  rememberSubmission,
  confluenceAsUser,
  confluencePageTitleAsUser,
  issuePhotoAsUser,
  sitePlanStore,
  proceduresStore,
  teamworkGraphAsUser,
  jsmAvailableAsUser,
  allowAppToFileRequestsAsUser,
  quickSetupAsUser,
  allowLlm,
  enqueueMigrations,
  enqueueReport,
  getJira,
  getRepo,
  intakeBaseUrl,
  llm,
  log,
  now,
  runMigrations,
  userHas,
} from './backend/platform';
import { guard, resolverHandlers, type ResolverName } from './backend/resolvers';
import { purgeOldReports, reassessAll, requeuePending, syncFixingRisks, topRisksText } from './backend/sweep';

// ---- Custom UI resolvers ----
// Every permission check happens inside the handler (see backend/resolvers.ts), behind guard().
interface ResolverRequest {
  payload: unknown;
  context: unknown;
}

async function runResolver(name: ResolverName, req: ResolverRequest) {
  const ctx = req.context as { accountId?: string; cloudId?: string };
  const accountId = ctx.accountId ?? 'unknown';
  const deps = {
    repo: await getRepo(),
    jira: await getJira(),
    now,
    userHas,
    intakeBaseUrl,
    enqueueReport,
    log,
    confluence: confluenceAsUser,
    quickSetup: quickSetupAsUser,
    graph: () => teamworkGraphAsUser(ctx.cloudId),
    procedures: proceduresStore,
    pageTitle: confluencePageTitleAsUser,
    issuePhoto: issuePhotoAsUser,
    sitePlans: sitePlanStore,
    jsmAvailable: jsmAvailableAsUser,
    allowAppRequests: allowAppToFileRequestsAsUser,
  };
  const handlers = resolverHandlers(deps, () => accountId);
  return guard(deps, name, () => (handlers[name] as (p: unknown) => Promise<unknown>)(req.payload));
}

// Written out one by one (not in a loop) so static analysis, such as Atlassian's FSRT
// scanner, can trace every resolver. test/index.resolvers.test.ts checks none is missing.
const resolver = new Resolver();
resolver.define('bootstrap', (req) => runResolver('bootstrap', req));
resolver.define('radar', (req) => runResolver('radar', req));
resolver.define('riskStory', (req) => runResolver('riskStory', req));
resolver.define('startFix', (req) => runResolver('startFix', req));
resolver.define('dismiss', (req) => runResolver('dismiss', req));
resolver.define('reopen', (req) => runResolver('reopen', req));
resolver.define('briefing', (req) => runResolver('briefing', req));
resolver.define('siteSettings', (req) => runResolver('siteSettings', req));
resolver.define('serviceDesks', (req) => runResolver('serviceDesks', req));
resolver.define('requestTypes', (req) => runResolver('requestTypes', req));
resolver.define('saveSite', (req) => runResolver('saveSite', req));
resolver.define('qrCodes', (req) => runResolver('qrCodes', req));
resolver.define('rotateToken', (req) => runResolver('rotateToken', req));
resolver.define('loadDemo', (req) => runResolver('loadDemo', req));
resolver.define('removeDemo', (req) => runResolver('removeDemo', req));
resolver.define('setupCheck', (req) => runResolver('setupCheck', req));
resolver.define('confluenceSpaces', (req) => runResolver('confluenceSpaces', req));
resolver.define('publishReport', (req) => runResolver('publishReport', req));
resolver.define('quickSetup', (req) => runResolver('quickSetup', req));
resolver.define('riskContext', (req) => runResolver('riskContext', req));
resolver.define('fixPhotos', (req) => runResolver('fixPhotos', req));
resolver.define('sitePlan', (req) => runResolver('sitePlan', req));
resolver.define('saveSitePlan', (req) => runResolver('saveSitePlan', req));
resolver.define('proceduresPage', (req) => runResolver('proceduresPage', req));
resolver.define('saveProceduresPage', (req) => runResolver('saveProceduresPage', req));
resolver.define('createStarterProcedures', (req) => runResolver('createStarterProcedures', req));
export const handler = resolver.getDefinitions();

// ---- Product events ----
interface IssueEvent {
  eventType?: string;
  issue?: { id?: string; key?: string; fields?: { project?: { key?: string } } };
}

/** "Created" events can be missed for some JSM requests; recover recent ones from updates. */
const RECOVER_WINDOW_MS = 2 * 3_600_000;

export async function onIssueEvent(event: IssueEvent): Promise<void> {
  const issueId = event.issue?.id ? String(event.issue.id) : null;
  if (!issueId) return;
  try {
    const repo = await getRepo();
    // Cheap filter first: ignore projects that aren't a Near-Miss Radar site.
    // Deletions are handled first and unfiltered: the issue may have been moved
    // out of the site's project before it was deleted.
    if (event.eventType === 'avi:jira:deleted:issue') {
      const out = await onIssueDeleted({ repo, jira: await getJira(), now }, issueId, event.issue?.key);
      if (out !== 'ignored') log('issue deleted', { issueId, outcome: out });
      return;
    }
    const projectKey = event.issue?.fields?.project?.key;
    const site = projectKey ? await repo.getSiteByProject(projectKey) : null;
    if (projectKey && !site) return;
    if (event.eventType === 'avi:jira:created:issue') {
      if (site) await enqueueReport(issueId, site.site.id);
      return;
    }
    if (event.eventType === 'avi:jira:updated:issue') {
      const jira = await getJira();
      const issue = await jira.getIssue(issueId);
      if (!issue) return;
      const outcome = await onIssueUpdated({ repo, jira, now }, issue);
      if (outcome !== 'ignored') log('fix task updated', { issue: issue.key, outcome });
      const recent = Date.now() - new Date(issue.created).getTime() < RECOVER_WINDOW_MS;
      if (outcome === 'ignored' && recent && !issue.labels.includes(FIX_TASK_LABEL)) {
        const owner = site ?? (await repo.getSiteByProject(issue.projectKey));
        if (owner && !(await repo.getReport(issue.id))) await enqueueReport(issue.id, owner.site.id);
      }
    }
  } catch (err) {
    log('issue event failed', { issueId, eventType: event.eventType, error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

// ---- Report analysis queue ----
interface ReportJob {
  body: { issueId?: string; siteId?: string };
  retryContext?: { retryCount: number };
}

export async function onReportJob(event: ReportJob): Promise<unknown> {
  const issueId = event.body?.issueId;
  if (!issueId) return undefined;
  try {
    const out = await processReport({ repo: await getRepo(), jira: await getJira(), llm, now, allowLlm }, String(issueId));
    log('report processed', {
      issueId,
      outcome: out.kind,
      ...(out.kind === 'processed'
        ? { event: out.event.kind, source: out.analysisSource, clusterId: out.cluster?.id ?? null, analysisError: out.analysisError }
        : {}),
    });
    return undefined;
  } catch (err) {
    const retries = event.retryContext?.retryCount ?? 0;
    log('report processing failed', { issueId, retries, error: err instanceof Error ? err.message : String(err) });
    if (retries < 4) {
      const { InvocationError, InvocationErrorCode } = await import('@forge/events');
      return new InvocationError({ retryAfter: 30 * (retries + 1), retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
    }
    return undefined;
  }
}

// ---- Public QR intake ----
export async function intake(request: WebRequest) {
  return handleIntake(
    { repo: await getRepo(), jira: await getJira(), enqueue: enqueueReport, allow: allowIntake, rememberSubmission, now, log },
    request,
  );
}

// ---- Lifecycle, migrations, housekeeping ----
export async function onLifecycle(): Promise<void> {
  await enqueueMigrations();
}

export async function onMigrationJob(): Promise<void> {
  const deadline = Date.now() + 120_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const applied = await runMigrations();
      if (applied.length) log('migrations applied', { applied });
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw lastError;
}

export async function hourly(): Promise<void> {
  await enqueueMigrations();
  const repo = await getRepo();
  const out = await reassessAll(repo, now());
  const purged = await purgeOldReports(repo, now());
  const requeued = await requeuePending(repo, enqueueReport, now());
  log('hourly reassess', { ...out, purged, requeued });
}

export async function fixSync(): Promise<void> {
  const out = await syncFixingRisks({ repo: await getRepo(), jira: await getJira(), now });
  if (out.resolved) log('fix sync', out);
}

// ---- Rovo agent action ----
// ---- Rovo agent actions and Rovo MCP tools (read-only, run as the asking user) ----
// Each caller only sees sites whose Jira space they can browse; a failed permission
// lookup counts as "no access".
const canSeeAsUser = async (projectKey: string) => {
  try {
    return (await userHas(['BROWSE_PROJECTS'], projectKey)).BROWSE_PROJECTS;
  } catch {
    return false;
  }
};
const text = (v: unknown, max: number) => String(v ?? '').slice(0, max);

export async function rovoTopRisks(payload: { siteName?: string }): Promise<string> {
  return topRisksText(await getRepo(), text(payload?.siteName, 120), now(), canSeeAsUser);
}

export async function rovoRiskStory(payload: { query?: string; siteName?: string }): Promise<string> {
  const { riskStoryText } = await import('./backend/rovoTools');
  return riskStoryText(await getRepo(), text(payload?.query, 120), text(payload?.siteName, 120), now(), canSeeAsUser);
}

export async function rovoRiskContext(payload: { query?: string; siteName?: string; context?: { cloudId?: string } }): Promise<string> {
  const { riskContextByQuery } = await import('./backend/rovoTools');
  const repo = await getRepo();
  return riskContextByQuery(
    { repo, graph: () => teamworkGraphAsUser(payload?.context?.cloudId), procedures: proceduresStore, log },
    text(payload?.query, 120),
    text(payload?.siteName, 120),
    now(),
    canSeeAsUser,
  );
}

export async function rovoShiftBriefing(payload: { siteName?: string }): Promise<string> {
  const { briefingText } = await import('./backend/rovoTools');
  return briefingText(await getRepo(), text(payload?.siteName, 120), now(), canSeeAsUser);
}
