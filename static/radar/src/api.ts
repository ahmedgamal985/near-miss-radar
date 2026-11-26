import { invoke, router } from '@forge/bridge';
import type {
  Bootstrap,
  BriefingView,
  QrLinks,
  RadarView,
  RequestType,
  RiskContextView,
  RiskStoryView,
  ProceduresPage,
  ServiceDesk,
  SetupCheckView,
  SiteSettings,
  FixPhotos,
} from './types';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export class ApiError extends Error {
  override name = 'ApiError';
}

async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  let res: Result<T>;
  try {
    res = (await invoke(name, payload)) as Result<T>;
  } catch {
    throw new ApiError("Couldn't reach Near-Miss Radar. Check your connection and try again.");
  }
  if (!res || typeof res !== 'object' || !('ok' in res)) throw new ApiError('Unexpected response. Reload the page.');
  if (!res.ok) throw new ApiError(res.error);
  return res.data;
}

export const api = {
  bootstrap: () => call<Bootstrap>('bootstrap'),
  radar: (siteId: string) => call<RadarView | null>('radar', { siteId }),
  riskStory: (clusterId: string) => call<RiskStoryView>('riskStory', { clusterId }),
  startFix: (clusterId: string, assigneeAccountId?: string) =>
    call<{ fixIssueKey: string }>('startFix', { clusterId, ...(assigneeAccountId ? { assigneeAccountId } : {}) }),
  riskContext: (clusterId: string) => call<RiskContextView>('riskContext', { clusterId }),
  fixPhotos: (clusterId: string) => call<FixPhotos>('fixPhotos', { clusterId }),
  sitePlan: (siteId: string) => call<{ image: string | null }>('sitePlan', { siteId }),
  saveSitePlan: (siteId: string, image: string | null) => call<boolean>('saveSitePlan', { siteId, image }),
  proceduresPage: (siteId: string) => call<ProceduresPage | null>('proceduresPage', { siteId }),
  saveProceduresPage: (siteId: string, link: string) => call<ProceduresPage | null>('saveProceduresPage', { siteId, link }),
  createStarterProcedures: (siteId: string, spaceId: string) => call<ProceduresPage>('createStarterProcedures', { siteId, spaceId }),
  dismiss: (clusterId: string, reason: string) => call<true>('dismiss', { clusterId, reason }),
  reopen: (clusterId: string) => call<true>('reopen', { clusterId }),
  briefing: (siteId: string) => call<BriefingView | null>('briefing', { siteId }),
  siteSettings: (siteId: string) => call<SiteSettings>('siteSettings', { siteId }),
  serviceDesks: () => call<ServiceDesk[]>('serviceDesks'),
  requestTypes: (serviceDeskId: string) => call<RequestType[]>('requestTypes', { serviceDeskId }),
  saveSite: (input: Record<string, unknown>) => call<{ id: string }>('saveSite', input),
  qrCodes: (siteId: string) => call<QrLinks>('qrCodes', { siteId }),
  rotateToken: (siteId: string) => call<true>('rotateToken', { siteId }),
  removeDemo: (siteId: string) => call<true>('removeDemo', { siteId }),
  setupCheck: (siteId: string) => call<SetupCheckView>('setupCheck', { siteId }),
  confluenceSpaces: (siteId: string) => call<Array<{ id: string; key: string; name: string }>>('confluenceSpaces', { siteId }),
  publishReport: (siteId: string, spaceId: string) => call<{ id: string; url: string; title: string }>('publishReport', { siteId, spaceId }),
  quickSetup: () => call<{ projectKey: string; serviceDeskId: string; requestTypeId: string; created: string[] }>('quickSetup', {}),
  loadDemo: (input: { projectKey: string; serviceDeskId: string; requestTypeId: string }) =>
    call<{ siteId: string; created: number }>('loadDemo', input),
};

/** Open a Jira admin page (relative path only) in a new tab. */
export function openJiraPath(path: string): void {
  if (!path.startsWith('/') || path.startsWith('//')) return;
  void router.open(path);
}

/** Open an Atlassian page outside this site in a new tab (https only). */
export function openExternal(url: string): void {
  if (!/^https:\/\/[a-z0-9.-]+\.atlassian\.(com|net)\//i.test(url)) return;
  void router.open(url);
}

/** Open a Jira work item in a new tab. */
export function openIssue(key: string): void {
  void router.open(`/browse/${encodeURIComponent(key)}`);
}
