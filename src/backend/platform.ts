/**
 * Forge-only wiring. Everything here touches @forge/* at runtime and is kept
 * thin; the logic it calls is tested without Forge.
 */
import { forgeLlm } from './ai/llm';
import { SqlRepo, forgeSqlPort, type SqlPort } from './db/sqlRepo';
import { hashLegacyReporterRefs } from './db/cleanup';
import type { Repo } from './db/repo';
import { forgeJira, type ForgeJira } from './jira/forgeJira';

export const REPORT_QUEUE = 'report-queue';
export const MIGRATION_QUEUE = 'migration-queue';
export const INTAKE_WEBTRIGGER = 'report-intake';

/** At most this many QR reports per site per window. Stops floods, never blocks real use. */
export const RATE_LIMIT = { max: 60, windowMinutes: 10 } as const;

let repoPromise: Promise<Repo> | null = null;
const CLEANUP_KEY = 'cleanup-reporter-refs-v1';

/** Replace account ids stored by earlier versions, once per install. Never blocks the app. */
async function cleanupOnce(port: SqlPort): Promise<void> {
  try {
    const { kvs } = await import('@forge/kvs');
    if (await kvs.get(CLEANUP_KEY)) return;
    const changed = await hashLegacyReporterRefs(port);
    await kvs.set(CLEANUP_KEY, new Date().toISOString());
    log('old account ids replaced', { changed });
  } catch (err) {
    log('account id cleanup skipped', { error: err instanceof Error ? err.message.slice(0, 300) : String(err) });
  }
}

/**
 * The database is created right after install by a background job, but a user
 * can open the app before that job runs. So the first use in each runtime also
 * makes sure the tables exist (migrations are idempotent and cheap once applied).
 */
export function getRepo(): Promise<Repo> {
  repoPromise ??= (async () => {
    const port = await forgeSqlPort();
    // Right after install the tables may still be being created (by the install job or another
    // runtime). Wait for them, up to ~15 s, so the very first screen never shows an error.
    for (let attempt = 0; ; attempt++) {
      try {
        const applied = await runMigrations();
        if (applied.length) log('migrations applied on demand', { applied });
      } catch (err) {
        const cause = (err as { cause?: unknown }).cause;
        log('on-demand migration skipped', {
          attempt,
          error: err instanceof Error ? err.message : String(err),
          // The SQL error behind "Failed to execute migration" (no data, only the database's message).
          cause: cause instanceof Error ? cause.message.slice(0, 300) : cause ? String(cause).slice(0, 300) : null,
        });
      }
      try {
        await port.query('SELECT id FROM sites LIMIT 1');
        break;
      } catch (err) {
        if (attempt >= 9) throw err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    await cleanupOnce(port);
    return new SqlRepo(port);
  })().catch((err) => {
    repoPromise = null;
    throw err;
  });
  return repoPromise;
}

let jiraPromise: Promise<ForgeJira> | null = null;
export function getJira(): Promise<ForgeJira> {
  jiraPromise ??= forgeJira();
  return jiraPromise;
}

export const llm = forgeLlm;
export const now = () => new Date();

export function log(message: string, data: Record<string, unknown> = {}): void {
  // Never log report text, names or tokens: ids and error messages only.
  console.log(JSON.stringify({ app: 'near-miss-radar', message, ...data }));
}

export async function enqueueReport(issueId: string, siteId: string, delaySeconds = 0): Promise<void> {
  const { Queue } = await import('@forge/events');
  // One report at a time per site, so two reports can't race into two stories.
  await new Queue({ key: REPORT_QUEUE }).push([
    {
      body: { issueId, siteId },
      concurrency: { key: `site-${siteId}`.slice(0, 64), limit: 1 },
      ...(delaySeconds > 0 ? { delayInSeconds: Math.min(900, Math.round(delaySeconds)) } : {}),
    },
  ]);
}

export async function enqueueMigrations(): Promise<void> {
  const { Queue } = await import('@forge/events');
  await new Queue({ key: MIGRATION_QUEUE }).push([{ body: { run: true } }]);
}

/**
 * Atomic slot counter: each allowed event claims a numbered key with
 * FAIL_IF_EXISTS, so at most `max` events can ever be allowed per bucket,
 * even under concurrent requests. A hint key only speeds up finding the next
 * free slot. Pure logic is in `claimSlots` so it can be tested.
 */
export interface SlotStore {
  getHint(key: string): Promise<number | undefined>;
  setHint(key: string, value: number): Promise<void>;
  /** Resolves true if the slot was free and is now claimed, false if taken. */
  claim(key: string): Promise<boolean>;
}

export async function claimSlots(store: SlotStore, bucket: string, add: number, max: number): Promise<boolean> {
  const hintKey = `rh:${bucket}`.slice(0, 100);
  let i = (await store.getHint(hintKey)) ?? 0;
  let claimed = 0;
  for (let attempts = 0; claimed < add && attempts < add + 25; attempts++) {
    if (i >= max) break;
    if (await store.claim(`rs:${bucket}:${i}`.slice(0, 100))) claimed++;
    i++;
  }
  await store.setHint(hintKey, i).catch(() => undefined);
  return claimed >= add;
}

async function kvsSlotStore(ttlMinutes: number): Promise<SlotStore> {
  const { kvs } = await import('@forge/kvs');
  const ttl = { value: ttlMinutes, unit: 'MINUTES' as const };
  return {
    getHint: (key) => kvs.get<number>(key),
    setHint: (key, value) => kvs.set(key, value, { ttl }),
    async claim(key) {
      try {
        await kvs.set(key, 1, { ttl, keyPolicy: 'FAIL_IF_EXISTS' });
        return true;
      } catch (err) {
        if (/exist|conflict|precondition|409/i.test(String(err))) return false;
        throw err;
      }
    },
  };
}

/** True if the event fits in the bucket. Fails open: a storage outage must never block a safety report. */
async function countInWindow(bucket: string, add: number, max: number, ttlMinutes: number): Promise<boolean> {
  try {
    return await claimSlots(await kvsSlotStore(ttlMinutes), bucket, add, max);
  } catch (err) {
    log('rate limiter unavailable, allowing', { bucket: bucket.split(':')[0], error: err instanceof Error ? err.message : String(err) });
    return true;
  }
}

export async function allowIntake(bucket: string, max: number): Promise<boolean> {
  const window = Math.floor(Date.now() / (RATE_LIMIT.windowMinutes * 60_000));
  return countInWindow(`${bucket}:${window}`, 1, max, RATE_LIMIT.windowMinutes * 2);
}

/**
 * Idempotency for the QR form: remember which tracking code a form submission
 * produced for a day, so a resend after a timeout does not file a duplicate.
 */
export async function rememberSubmission(key: string, trackingCode?: string): Promise<string | null> {
  const { kvs } = await import('@forge/kvs');
  const k = key.slice(0, 200);
  if (trackingCode) {
    await kvs.set(k, trackingCode, { ttl: { value: 1, unit: 'DAYS' } });
    return trackingCode;
  }
  return (await kvs.get<string>(k)) ?? null;
}

/** Daily caps on Forge LLM calls (usage is billed to the developer). */
export const DAILY_LLM_CALLS = 2000;
export const DAILY_LLM_CALLS_PER_SITE = 600;
export async function allowLlm(calls: number, siteId: string): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  // Same atomic counter as the rate limits, one bucket per day.
  const site = await countInWindow(`llm:${siteId}:${day}`, calls, DAILY_LLM_CALLS_PER_SITE, 60 * 26);
  if (!site) return false;
  return countInWindow(`llm:all:${day}`, calls, DAILY_LLM_CALLS, 60 * 26);
}

export async function intakeBaseUrl(): Promise<string> {
  const { webTrigger } = await import('@forge/api');
  return webTrigger.getUrl(INTAKE_WEBTRIGGER);
}

export type Permission = 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'CREATE_ISSUES' | 'ADMINISTER_PROJECTS' | 'ADMINISTER';

/** Checks the CURRENT USER's Jira permissions (asUser), never the app's. */
export async function userHas(permissions: Permission[], projectKey?: string): Promise<Record<Permission, boolean>> {
  const { asUser, route } = await import('@forge/api');
  const perms = permissions.join(',');
  const path = projectKey
    ? route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${perms}`
    : route`/rest/api/3/mypermissions?permissions=${perms}`;
  const res = await asUser().requestJira(path, { headers: { Accept: 'application/json' } });
  const out = Object.fromEntries(permissions.map((p) => [p, false])) as Record<Permission, boolean>;
  if (!res.ok) {
    log('permission check failed', { status: res.status, projectKey: projectKey ?? null });
    return out;
  }
  const body = (await res.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
  for (const p of permissions) out[p] = body.permissions?.[p]?.havePermission === true;
  return out;
}

export async function runMigrations(): Promise<string[]> {
  const { migrationRunner } = await import('@forge/sql');
  const { MIGRATIONS } = await import('./db/schema');
  let runner = migrationRunner;
  const known = new Set(runner.getEnqueued().map((m) => m.name));
  for (const [name, statement] of MIGRATIONS) if (!known.has(name)) runner = runner.enqueue(name, statement);
  return runner.run();
}

/**
 * Confluence as the asking user, so their space permissions decide where a
 * report can be published. Fails with a clear message when the app is not
 * installed on Confluence for this site.
 */
export async function confluenceAsUser(): Promise<import('./confluenceReport').ConfluencePort> {
  const { asUser, route } = await import('@forge/api');
  const { ConfluenceUnavailableError } = await import('./confluenceReport');
  const unavailable = () =>
    new ConfluenceUnavailableError(
      "Confluence isn't available to Near-Miss Radar on this site. Install the app on Confluence too (same installation link, choose Confluence), then try again.",
    );
  return {
    async listSpaces() {
      const res = await asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=100&type=global&status=current`, { headers: { Accept: 'application/json' } });
      if (res.status === 401 || res.status === 403 || res.status === 404) throw unavailable();
      if (!res.ok) throw new Error(`List spaces failed (${res.status})`);
      const body = (await res.json()) as { results?: Array<{ id: string; key: string; name: string }> };
      return (body.results ?? []).map((s) => ({ id: String(s.id), key: s.key, name: s.name }));
    },
    async createPage(spaceId, title, storageHtml, parentId) {
      const res = await asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ spaceId, status: 'current', title, ...(parentId ? { parentId } : {}), body: { representation: 'storage', value: storageHtml } }),
      });
      if (res.status === 401 || res.status === 404) throw unavailable();
      if (!res.ok) {
        const text = await res.text();
        if (res.status === 403) throw new ConfluenceUnavailableError("You don't have permission to create pages in that space.");
        if (res.status === 400 && /title|already exists/i.test(text)) {
          throw new ConfluenceUnavailableError(`A page called "${title}" already exists in that space. Link that page instead, or choose another space.`);
        }
        throw new Error(`Create page failed (${res.status}): ${text.slice(0, 200)}`);
      }
      const body = (await res.json()) as { id: string; _links?: { webui?: string } };
      // Full-width layout reads better for the risk table. Cosmetic: never fail the publish on it.
      for (const key of ['content-appearance-published', 'content-appearance-draft']) {
        try {
          const prop = await asUser().requestConfluence(route`/wiki/api/v2/pages/${String(body.id)}/properties`, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ key, value: 'full-width' }),
          });
          if (!prop.ok) log('page layout not set', { status: prop.status });
        } catch {
          /* layout only */
        }
      }
      return { id: String(body.id), url: `/wiki${body._links?.webui ?? `/pages/viewpage.action?pageId=${body.id}`}` };
    },
    async updatePage(pageId, title, storageHtml) {
      const cur = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
      if (!cur.ok) throw new Error(`Read page failed (${cur.status})`);
      const page = (await cur.json()) as { version?: { number?: number } };
      const res = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: pageId, status: 'current', title, body: { representation: 'storage', value: storageHtml }, version: { number: (page.version?.number ?? 1) + 1 } }),
      });
      if (!res.ok) throw new Error(`Update page failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    },
  };
}

/** Service space templates to try, most fitting first (sites differ in what they offer). */
export const SERVICE_TEMPLATES = [
  'com.atlassian.servicedesk:simplified-facilities-service-desk',
  'com.atlassian.servicedesk:company-managed-general-service-project',
  'com.atlassian.servicedesk:simplified-it-service-management',
];

/**
 * Jira as the admin who clicked "Set up for me": the space, resolution and
 * request type are created with THEIR permissions, and they own them.
 */
export async function quickSetupAsUser(): Promise<import('./quickSetup').QuickSetupPort> {
  const { asUser, route } = await import('@forge/api');
  const { NameTakenError, KeyTakenError } = await import('./quickSetup');
  const { JiraError } = await import('./jira/forgeJira');
  const call = (path: ReturnType<typeof route>, init?: RequestInit) => asUser().requestJira(path, init as never);
  const json = { Accept: 'application/json', 'Content-Type': 'application/json' };
  async function ok(res: Awaited<ReturnType<typeof call>>, what: string) {
    if (res.ok) return res;
    const text = (await res.text()).slice(0, 300);
    if (res.status === 403) throw new JiraError(`${what}: only Jira admins can do this.`, 403);
    throw new JiraError(`${what} failed (${res.status}): ${text}`, res.status);
  }
  return {
    async myAccountId() {
      const res = await ok(await call(route`/rest/api/3/myself`, { headers: json }), 'Read your account');
      return ((await res.json()) as { accountId: string }).accountId;
    },
    async listResolutions() {
      const res = await ok(await call(route`/rest/api/3/resolution`, { headers: json }), 'List resolutions');
      return ((await res.json()) as Array<{ name: string }>).map((r) => r.name);
    },
    async createResolution(name, description) {
      await ok(await call(route`/rest/api/3/resolution`, { method: 'POST', headers: json, body: JSON.stringify({ name, description }) }), 'Create the Done resolution');
    },
    async projectExists(key) {
      const res = await call(route`/rest/api/3/project/${key}`, { headers: json });
      if (res.status === 404) return false;
      await ok(res, 'Check space key');
      return true;
    },
    async listServiceDesks() {
      const res = await ok(await call(route`/rest/servicedeskapi/servicedesk?limit=100`, { headers: json }), 'List service spaces');
      const body = (await res.json()) as { values: Array<{ id: string; projectKey: string; projectName: string }> };
      return body.values.map((v) => ({ id: String(v.id), projectKey: v.projectKey, projectName: v.projectName }));
    },
    async projectInfo(key) {
      const res = await ok(await call(route`/rest/api/3/project/${key}`, { headers: json }), 'Read space');
      const body = (await res.json()) as { id: string | number; description?: string };
      return { id: String(body.id), description: body.description ?? '' };
    },
    async createServiceProject({ key, name, leadAccountId, description }) {
      let last = '';
      for (const projectTemplateKey of SERVICE_TEMPLATES) {
        const res = await call(route`/rest/api/3/project`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ key, name, description, leadAccountId, projectTypeKey: 'service_desk', projectTemplateKey, assigneeType: 'UNASSIGNED' }),
        });
        if (res.ok) {
          const body = (await res.json()) as { id: number | string; key: string };
          return { id: String(body.id), key: body.key };
        }
        const text = await res.text();
        let errors: Record<string, string> = {};
        try {
          errors = ((JSON.parse(text) as { errors?: Record<string, string> }).errors ?? {});
        } catch {
          /* not JSON */
        }
        if (res.status === 400 && errors.projectName) throw new NameTakenError(errors.projectName);
        if (res.status === 400 && errors.projectKey) throw new KeyTakenError(errors.projectKey);
        if (res.status === 403) throw new JiraError('Creating a service space needs the Jira admin permission.', 403);
        last = `(${res.status}) ${text.slice(0, 200)}`;
        // Otherwise the template isn't available on this site: try the next one.
      }
      throw new JiraError(`Create service space failed ${last}`, 400);
    },
    async findServiceDesk(projectKey) {
      const res = await ok(await call(route`/rest/servicedeskapi/servicedesk?limit=100`, { headers: json }), 'List service spaces');
      const body = (await res.json()) as { values: Array<{ id: string; projectKey: string }> };
      const d = body.values.find((v) => v.projectKey === projectKey);
      return d ? { id: String(d.id) } : null;
    },
    async projectIssueTypes(projectKey) {
      const res = await ok(await call(route`/rest/api/3/project/${projectKey}`, { headers: json }), 'Read space');
      const body = (await res.json()) as { issueTypes?: Array<{ id: string; name: string; subtask?: boolean }> };
      return (body.issueTypes ?? []).map((t) => ({ id: String(t.id), name: t.name, subtask: !!t.subtask }));
    },
    async addIssueTypeToProject(projectId, typeName) {
      const schemes = await ok(await call(route`/rest/api/3/issuetypescheme/project?projectId=${projectId}`, { headers: json }), 'Read work type scheme');
      const schemeId = ((await schemes.json()) as { values: Array<{ issueTypeScheme: { id: string } }> }).values[0]?.issueTypeScheme.id;
      const all = await ok(await call(route`/rest/api/3/issuetype`, { headers: json }), 'List work types');
      const type = ((await all.json()) as Array<{ id: string; name: string; subtask?: boolean; scope?: unknown }>).find(
        (t) => t.name.toLowerCase() === typeName.toLowerCase() && !t.subtask && !t.scope,
      );
      if (!schemeId || !type) throw new Error('No scheme or work type to add');
      await ok(
        await call(route`/rest/api/3/issuetypescheme/${String(schemeId)}/issuetype`, { method: 'PUT', headers: json, body: JSON.stringify({ issueTypeIds: [String(type.id)] }) }),
        'Add the Task work type',
      );
    },
    async listRequestTypes(serviceDeskId) {
      const res = await ok(await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`, { headers: json }), 'List request types');
      const body = (await res.json()) as { values: Array<{ id: string; name: string; issueTypeId: string }> };
      return body.values.map((v) => ({ id: String(v.id), name: v.name, issueTypeId: String(v.issueTypeId) }));
    },
    async createRequestType(serviceDeskId, input) {
      const res = await ok(
        // Jira marks this endpoint experimental and requires an explicit opt-in header.
        await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`, {
          method: 'POST',
          headers: { ...json, 'X-ExperimentalApi': 'opt-in' },
          body: JSON.stringify(input),
        }),
        'Create the request type',
      );
      return { id: String(((await res.json()) as { id: string }).id) };
    },
    allowAppToFileRequests: allowAppToFileRequestsAsUser,
  };
}

/**
 * Atlassian Teamwork Graph as the current user (curated queries only), so the
 * context shown for a risk is limited to what that person can already see.
 */
export async function teamworkGraphAsUser(cloudId: string | undefined): Promise<import('./context/riskContext').TwgPort> {
  const { asUser, route } = await import('@forge/api');
  const { GraphUnavailableError } = await import('./context/riskContext');
  if (!cloudId) throw new GraphUnavailableError('No cloud id in the request context');
  const headers = { 'X-Query-Context': `ari:cloud:platform::site/${cloudId}` };
  return {
    async query(operationName, query, variables) {
      const res = await asUser().requestTeamworkGraph(query, variables, operationName, undefined, headers);
      if (res.status === 401 || res.status === 403) throw new GraphUnavailableError(`Teamwork Graph refused the request (${res.status})`);
      if (!res.ok) throw new Error(`Teamwork Graph request failed (${res.status})`);
      return (await res.json()) as never;
    },
    async projectAri(projectKey) {
      const res = await asUser().requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const body = (await res.json()) as { id: string | number };
      return `ari:cloud:jira:${cloudId}:project/${body.id}`;
    },
    pageAri: (pageId) => `ari:cloud:confluence:${cloudId}:page/${pageId}`,
  };
}

/** Each site's procedures page, kept in app storage. */
export const proceduresStore: import('./context/service').ProceduresStore = {
  async get(siteId) {
    const { kvs } = await import('@forge/kvs');
    return (await kvs.get<import('./context/service').ProceduresPage>(`procedures:${siteId}`.slice(0, 100))) ?? null;
  },
  async set(siteId, page) {
    const { kvs } = await import('@forge/kvs');
    const key = `procedures:${siteId}`.slice(0, 100);
    if (page) await kvs.set(key, page);
    else await kvs.delete(key);
  },
};

/** Title of a Confluence page the current user can see, or null. */
export async function confluencePageTitleAsUser(pageId: string): Promise<string | null> {
  const { asUser, route } = await import('@forge/api');
  const res = await asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  return ((await res.json()) as { title?: string }).title ?? null;
}

/** True if Jira Service Management is licensed and accessible on this site. */
export async function jsmAvailableAsUser(): Promise<boolean> {
  const { asUser, route } = await import('@forge/api');
  const res = await asUser().requestJira(route`/rest/api/3/project/type/service_desk/accessible`, { headers: { Accept: 'application/json' } });
  if (res.status === 404) return false;
  // Anything else (including errors) must not block setup: assume it's there.
  return true;
}

let appAccount: Promise<string> | null = null;
/** The app's own Atlassian account id (QR reports are filed as this account). */
export function appAccountId(): Promise<string> {
  appAccount ??= (async () => {
    const { asApp, route } = await import('@forge/api');
    const res = await asApp().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Read app account failed (${res.status})`);
    return ((await res.json()) as { accountId: string }).accountId;
  })().catch((err) => {
    appAccount = null;
    throw err;
  });
  return appAccount;
}

/**
 * As the admin: add the app's account as a customer of a service space, so the
 * requests it files from QR posters are accepted (new spaces only take requests
 * from listed customers). Adding an existing customer is harmless.
 */
export async function allowAppToFileRequestsAsUser(serviceDeskId: string): Promise<void> {
  const { asApp, asUser, route } = await import('@forge/api');
  const accountId = await appAccountId();
  const init = {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountIds: [accountId] }),
  };
  // The app can usually add itself (no consent needed). If it can't, the admin who clicked does it.
  const appRes = await asApp().requestJira(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/customer`, init);
  if (appRes.ok) return;
  const appStatus = appRes.status;
  // As the user this may throw NeedsAuthenticationError; it must reach Forge so it can ask the admin for access.
  const res = await asUser().requestJira(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/customer`, init);
  if (!res.ok) throw new Error(`Add the app as a customer failed (app ${appStatus}, user ${res.status}): ${(await res.text()).slice(0, 200)}`);
}

export interface IssuePhoto {
  issueKey: string;
  filename: string;
  created: string;
  /** A small thumbnail as a data URL, so the page needs no extra image permissions. */
  dataUrl: string;
}

/** As the user: a thumbnail of the newest image attached to an issue, or null. */
export async function issuePhotoAsUser(issueKey: string): Promise<IssuePhoto | null> {
  const { asUser, route } = await import('@forge/api');
  const res = await asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=attachment`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const body = (await res.json()) as { fields?: { attachment?: Array<{ id: string; filename: string; mimeType: string; created: string }> } };
  const images = (body.fields?.attachment ?? []).filter((a) => /^image\/(jpeg|png|webp|gif)$/.test(a.mimeType)).sort((a, b) => b.created.localeCompare(a.created));
  const img = images[0];
  if (!img) return null;
  // Jira answers 406 to "Accept: image/*" here, so ask for anything. Fall back to the file itself.
  let thumb = await asUser().requestJira(route`/rest/api/3/attachment/thumbnail/${img.id}?redirect=false&fallbackToDefault=false&width=640&height=480`, {
    headers: { Accept: '*/*' },
  });
  if (!thumb.ok) thumb = await asUser().requestJira(route`/rest/api/3/attachment/content/${img.id}?redirect=false`, { headers: { Accept: '*/*' } });
  if (!thumb.ok) return null;
  const type = (thumb.headers.get('content-type') ?? img.mimeType).split(';')[0]!.trim();
  if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
  const bytes = Buffer.from(await thumb.arrayBuffer());
  if (bytes.length > 1_500_000) return null;
  return { issueKey, filename: img.filename.slice(0, 120), created: img.created, dataUrl: `data:${type};base64,${bytes.toString('base64')}` };
}

/** The site plan image for each site (a compressed data URL, well under the KVS value limit). */
export const sitePlanStore = {
  async get(siteId: string): Promise<string | null> {
    const { kvs } = await import('@forge/kvs');
    return (await kvs.get<string>(`plan:${siteId}`)) ?? null;
  },
  async set(siteId: string, image: string | null): Promise<void> {
    const { kvs } = await import('@forge/kvs');
    if (image) await kvs.set(`plan:${siteId}`, image);
    else await kvs.delete(`plan:${siteId}`);
  },
};
