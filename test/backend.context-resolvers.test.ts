import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import type { Permission } from '../src/backend/platform';
import { guard, resolverHandlers, type ResolverDeps } from '../src/backend/resolvers';
import { processReport } from '../src/backend/pipeline/processReport';
import type { ProceduresPage } from '../src/backend/context/service';
import type { TwgPort } from '../src/backend/context/riskContext';
import { SITE } from './fixtures';
import { FakeJira, fileQrReport, scriptedLlm } from './helpers';

const NOW = new Date('2026-11-12T10:00:00Z');
let repo: MemoryRepo;
let jira: FakeJira;
let granted: Set<Permission>;
let stored: Map<string, ProceduresPage>;
let extra: Partial<ResolverDeps>;

const graph: TwgPort = {
  async query(op) {
    if (op === 'nearmiss_siteContext') {
      return {
        data: {
          items: { edges: [{ node: { key: 'SAFE-50', summary: 'Fix: scaffold guard rail at Gate 4', status: { name: 'Done', statusCategory: { key: 'done' } }, assignee: { accountId: 'u9', name: 'Sara' } } }] },
          teams: { edges: [] },
          pages: { edges: [{ node: { title: 'Working at height', webUrl: null, owner: null } }] },
        },
      } as never;
    }
    return { data: {} } as never;
  },
  projectAri: async () => 'ari:space',
  pageAri: (id) => `ari:page/${id}`,
};

function handlers() {
  const deps: ResolverDeps = {
    repo,
    jira: jira as never,
    now: () => NOW,
    userHas: async (perms) => Object.fromEntries(perms.map((p) => [p, granted.has(p)])) as Record<Permission, boolean>,
    intakeBaseUrl: async () => 'https://example.test/x1/abc',
    enqueueReport: async () => {},
    log: () => {},
    procedures: { get: async (id) => stored.get(id) ?? null, set: async (id, p) => void (p ? stored.set(id, p) : stored.delete(id)) },
    pageTitle: async (id) => (id === '123' ? 'Safe work procedures' : null),
    ...extra,
  };
  const h = resolverHandlers(deps, () => 'acc-lead');
  return new Proxy(h, {
    get: (t, k: string) => (payload?: unknown) => guard(deps, k, () => (t as Record<string, (p: unknown) => Promise<unknown>>)[k]!(payload)),
  }) as unknown as Record<keyof typeof h, (p?: unknown) => Promise<{ ok: boolean; data?: unknown; error?: string }>>;
}

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeJira();
  granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES', 'CREATE_ISSUES']);
  stored = new Map();
  extra = { graph: async () => graph };
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'T'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  await fileQrReport(repo, jira, { id: '1', text: 'scaffold gate 4', zoneId: 'gate-4', createdAt: '2026-11-12T09:00:00.000Z' });
  await processReport(
    { repo, jira, now: () => NOW, llm: scriptedLlm({ scaffold: { severity: 5, confidence: 0.95, category: 'fall', object: 'scaffold' } }) },
    '1',
  );
});

describe('risk context resolver', () => {
  it('returns Teamwork Graph context to people who can act on the risk', async () => {
    stored.set(SITE.id, { pageId: '123', title: 'Safe work procedures' });
    const res = await handlers().riskContext({ clusterId: 'rc-1' });
    expect(res.ok).toBe(true);
    const v = res.data as { related: Array<{ key: string }>; procedures: Array<{ title: string }>; people: Array<{ name: string }>; fixedBefore: { key: string } | null };
    expect(v.related.map((r) => r.key)).toEqual(['SAFE-50']);
    expect(v.fixedBefore?.key).toBe('SAFE-50');
    expect(v.procedures.map((p) => p.title)).toEqual(['Working at height']);
    expect(v.people[0]!.name).toBe('Sara');
  });

  it('is hidden from people who cannot act, and degrades when the graph is unavailable', async () => {
    granted = new Set(['BROWSE_PROJECTS']);
    expect((await handlers().riskContext({ clusterId: 'rc-1' })).ok).toBe(false);
    granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    extra = { graph: async () => ({ ...graph, query: async () => ({ errors: [{ message: 'denied' }] }) }) };
    const res = await handlers().riskContext({ clusterId: 'rc-1' });
    expect(res.ok).toBe(true);
    expect((res.data as { status: string }).status).toBe('unavailable');
  });
});

describe('fix task assignee', () => {
  it('passes the chosen person to Jira and rejects malformed ids', async () => {
    const h = handlers();
    expect((await h.startFix({ clusterId: 'rc-1', assigneeAccountId: 'bad id!' })).ok).toBe(false);
    expect((await h.startFix({ clusterId: 'rc-1', assigneeAccountId: '712020:abc-1' })).ok).toBe(true);
    expect(jira.created[0]!.assigneeAccountId).toBe('712020:abc-1');
  });
});

describe('procedures page (admins only)', () => {
  it('links a page by its Confluence link, checks it opens, and can clear it', async () => {
    const h = handlers();
    expect((await h.saveProceduresPage({ siteId: SITE.id, link: 'https://a.atlassian.net/wiki/spaces/S/pages/123/X' })).ok).toBe(false);
    granted.add('ADMINISTER');
    expect((await h.saveProceduresPage({ siteId: SITE.id, link: 'not a link' })).error).toMatch(/Confluence page/);
    expect((await h.saveProceduresPage({ siteId: SITE.id, link: 'https://a.atlassian.net/wiki/spaces/S/pages/999/X' })).error).toMatch(/Couldn't open/);
    const ok = await h.saveProceduresPage({ siteId: SITE.id, link: 'https://a.atlassian.net/wiki/spaces/S/pages/123/X' });
    expect(ok.data).toEqual({ pageId: '123', title: 'Safe work procedures' });
    expect((await h.proceduresPage({ siteId: SITE.id })).data).toEqual({ pageId: '123', title: 'Safe work procedures' });
    await h.saveProceduresPage({ siteId: SITE.id, link: '' });
    expect((await h.proceduresPage({ siteId: SITE.id })).data).toBeNull();
  });
});

describe('Jira Service Management check', () => {
  it('tells admins with no sites yet when JSM is missing', async () => {
    await repo.deleteSiteData(SITE.id);
    granted = new Set(['ADMINISTER']);
    extra = { jsmAvailable: async () => false };
    expect((await handlers().bootstrap()).data).toMatchObject({ sites: [], isAdmin: true, jsmAvailable: false });
    extra = { jsmAvailable: async () => { throw new Error('boom'); } };
    expect((await handlers().bootstrap()).data).toMatchObject({ jsmAvailable: true });
  });
});

describe('before and after photos', () => {
  const photo = (issueKey: string) => ({ issueKey, filename: 'p.jpg', created: '2026-11-12T10:00:00.000Z', dataUrl: 'data:image/jpeg;base64,AAAA' });

  it('shows the newest report photo next to the fix photo, only once there is a fix task', async () => {
    const asked: string[] = [];
    extra = { issuePhoto: async (key) => (asked.push(key), key === 'SAFE-1' || key === 'SAFE-77' ? photo(key) : null) };
    let res = await handlers().fixPhotos({ clusterId: 'rc-1' });
    expect(res.data).toEqual({ before: null, after: null });
    expect(asked).toEqual([]); // no fix task yet: nothing fetched

    const stored = (await repo.getCluster('rc-1'))!;
    await repo.saveCluster({ ...stored.cluster, status: 'fixing', fixIssueKey: 'SAFE-77' }, stored.version);
    const rec = (await repo.getReport('1'))!;
    await repo.saveReport({ ...rec, report: { ...rec.report, hasPhoto: true } });
    res = await handlers().fixPhotos({ clusterId: 'rc-1' });
    expect(res.data).toEqual({ before: photo('SAFE-1'), after: photo('SAFE-77') });
  });

  it('is hidden from people who cannot act on the risk', async () => {
    extra = { issuePhoto: async (key) => photo(key) };
    granted = new Set();
    expect((await handlers().fixPhotos({ clusterId: 'rc-1' })).ok).toBe(false);
  });
});

describe('site plan', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  let plans: Map<string, string>;
  beforeEach(() => {
    plans = new Map();
    extra = { sitePlans: { get: async (id) => plans.get(id) ?? null, set: async (id, img) => void (img ? plans.set(id, img) : plans.delete(id)) } };
  });

  it('lets admins upload a plan image that viewers can read, and rejects anything that is not an image', async () => {
    granted.add('ADMINISTER');
    expect((await handlers().saveSitePlan({ siteId: SITE.id, image: PNG })).ok).toBe(true);
    expect((await handlers().sitePlan({ siteId: SITE.id })).data).toEqual({ image: PNG });
    const bad = await handlers().saveSitePlan({ siteId: SITE.id, image: 'data:text/html;base64,PHNjcmlwdD4=' });
    expect(bad).toEqual({ ok: false, error: 'Use a JPEG, PNG or WebP image.' });
    const huge = await handlers().saveSitePlan({ siteId: SITE.id, image: `data:image/png;base64,${'A'.repeat(240_000)}` });
    expect(huge).toEqual({ ok: false, error: 'That image is too large. Try a smaller one.' });
    expect((await handlers().saveSitePlan({ siteId: SITE.id, image: null })).ok).toBe(true);
    expect(plans.size).toBe(0);
  });

  it('only admins can change it', async () => {
    expect((await handlers().saveSitePlan({ siteId: SITE.id, image: PNG })).ok).toBe(false);
  });
});
