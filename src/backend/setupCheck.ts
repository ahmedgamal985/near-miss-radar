/**
 * Setup check: tells a Jira admin exactly what is missing before it bites
 * (no "Done" resolution, no Task work type, a deleted request type...), with a
 * link to the Jira page where it is fixed. Read-only.
 */
import type { Repo, SiteRecord } from './db/repo';

export type CheckStatus = 'ok' | 'warn' | 'error' | 'info';

export interface SetupItem {
  id: string;
  status: CheckStatus;
  title: string;
  detail: string;
  /** Jira path where the admin fixes it (opened with router.open). */
  fixPath?: string;
  fixLabel?: string;
}

export interface SetupCheck {
  siteId: string;
  checkedAt: string;
  problems: number;
  items: SetupItem[];
}

export interface SetupPort {
  listServiceDesks(): Promise<Array<{ id: string; projectKey: string }>>;
  listRequestTypes(serviceDeskId: string): Promise<Array<{ id: string; name: string }>>;
  /** Names of required fields other than summary and description (a QR report can't fill them). */
  requestTypeExtraRequiredFields(serviceDeskId: string, requestTypeId: string): Promise<string[]>;
  projectIssueTypes(projectKey: string): Promise<string[]>;
  listResolutions(): Promise<string[]>;
}

const STUCK_MINUTES = 15;

async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await fn() };
  } catch {
    return { ok: false };
  }
}

export async function runSetupCheck(port: SetupPort, repo: Repo, rec: SiteRecord, now: Date): Promise<SetupCheck> {
  const key = rec.projectKey;
  const items: SetupItem[] = [];
  const projectSettings = `/plugins/servlet/project-config/${encodeURIComponent(key)}`;

  // 1. Service space and request type (where QR reports are filed).
  const desks = await attempt(() => port.listServiceDesks());
  const desk = desks.ok ? desks.value.find((d) => d.id === rec.serviceDeskId && d.projectKey === key) : undefined;
  if (!rec.serviceDeskId || !rec.requestTypeId) {
    items.push({ id: 'service-space', status: 'error', title: 'Service space not chosen', detail: 'Choose the service space and request type below, then save.' });
  } else if (!desk) {
    items.push({
      id: 'service-space',
      status: 'error',
      title: `Service space ${key} not found`,
      detail: 'It was deleted, or the app can no longer see it. Choose another service space below.',
    });
  } else {
    items.push({ id: 'service-space', status: 'ok', title: `Service space ${key}`, detail: 'QR reports are filed here.' });
    const types = await attempt(() => port.listRequestTypes(desk.id));
    const type = types.ok ? types.value.find((t) => t.id === rec.requestTypeId) : undefined;
    const extra = type ? await attempt(() => port.requestTypeExtraRequiredFields(desk.id, type.id)) : null;
    const blocking = extra?.ok ? extra.value : [];
    items.push(
      type && blocking.length
        ? {
            id: 'request-type',
            status: 'error',
            title: `Request type "${type.name}" needs fields a report can't fill`,
            detail: `Required: ${blocking.slice(0, 3).join(', ')}${blocking.length > 3 ? '…' : ''}. QR reports will be refused. Make these fields optional, or pick another request type below.`,
            fixPath: `${projectSettings}/request-types`,
            fixLabel: 'Open request types',
          }
        : type
        ? { id: 'request-type', status: 'ok', title: `Request type "${type.name}"`, detail: 'Used for every QR report.' }
        : {
            id: 'request-type',
            status: 'error',
            title: 'Request type missing',
            detail: 'The request type for QR reports was deleted or hidden. Pick another one below.',
            fixPath: `${projectSettings}/request-types`,
            fixLabel: 'Open request types',
          },
    );
  }

  // 2. Task work type (fix tasks).
  const issueTypes = await attempt(() => port.projectIssueTypes(key));
  const hasTask = issueTypes.ok && issueTypes.value.some((t) => t.toLowerCase() === 'task');
  items.push(
    hasTask
      ? { id: 'task-type', status: 'ok', title: 'Task work type', detail: 'Fix tasks can be created.' }
      : {
          id: 'task-type',
          status: 'error',
          title: 'No "Task" work type',
          detail: `Fix tasks are created as Tasks. Add the Task work type to ${key}.`,
          fixPath: `${projectSettings}/issuetypes`,
          fixLabel: 'Open work types',
        },
  );

  // 3. A "Done" resolution (new sites sometimes have none, which blocks closing anything).
  const resolutions = await attempt(() => port.listResolutions());
  const hasDone = resolutions.ok && resolutions.value.some((r) => r.trim().toLowerCase() === 'done');
  items.push(
    hasDone
      ? { id: 'resolution', status: 'ok', title: 'Resolution "Done"', detail: 'Fix tasks can be closed.' }
      : {
          id: 'resolution',
          status: 'error',
          title: 'No "Done" resolution',
          detail: 'Without it, nobody can close a fix task, so risks never resolve. Add a resolution called Done.',
          fixPath: '/secure/admin/ViewResolutions.jspa',
          fixLabel: 'Open resolutions',
        },
  );

  // 4. Processing queue: reports stuck before analysis.
  const stuckBefore = new Date(now.getTime() - STUCK_MINUTES * 60_000).toISOString();
  const stuck = (await repo.listPendingReports(stuckBefore, 50)).filter((r) => r.report.siteId === rec.site.id).length;
  items.push(
    stuck === 0
      ? { id: 'queue', status: 'ok', title: 'Report processing', detail: 'No reports are waiting.' }
      : {
          id: 'queue',
          status: 'warn',
          title: `${stuck} report${stuck === 1 ? '' : 's'} waiting`,
          detail: 'They are retried automatically every hour. If this stays, check the app logs.',
        },
  );

  // 5. AI analysis: is the LLM answering, or is the keyword fallback in use?
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const recent = (await repo.listReports(rec.site.id, since, 30)).filter((r) => r.status === 'analyzed');
  const ai = recent.filter((r) => r.analysisSource === 'ai').length;
  if (recent.length === 0) {
    items.push({ id: 'ai', status: 'info', title: 'AI analysis', detail: 'No reports in the last 7 days yet.' });
  } else if (ai > 0) {
    items.push({ id: 'ai', status: 'ok', title: 'AI analysis', detail: `${ai} of the last ${recent.length} reports were analysed by Forge LLM.` });
  } else {
    items.push({
      id: 'ai',
      status: 'warn',
      title: 'AI analysis unavailable',
      detail: 'Recent reports used the keyword fallback (still filed and linked). Forge LLMs may be down or the daily budget used up.',
    });
  }

  // 6. Optional hardening that the app cannot verify itself.
  items.push({
    id: 'validator',
    status: 'info',
    title: 'Photo validator (recommended)',
    detail: 'Add "Near-Miss Radar photo of the fix" to the Done transition of the Task workflow. The app already keeps risks open without a photo.',
    fixPath: `${projectSettings}/workflows`,
    fixLabel: 'Open workflows',
  });
  items.push({
    id: 'rovo',
    status: 'info',
    title: 'Ask Rovo',
    detail: 'With Rovo on your site, ask the Safety Radar agent about live risks. Its tools are also available to MCP clients once enabled in Atlassian Administration.',
  });

  return { siteId: rec.site.id, checkedAt: now.toISOString(), problems: items.filter((i) => i.status === 'error').length, items };
}
