import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import type { Permission } from '../src/backend/platform';
import { NO_ACCESS, guard, resolverHandlers, type ResolverDeps } from '../src/backend/resolvers';
import { processReport } from '../src/backend/pipeline/processReport';
import { SITE } from './fixtures';
import { FakeJira, fileQrReport, scriptedLlm } from './helpers';

const NOW = new Date('2026-11-12T10:00:00Z');
let repo: MemoryRepo;
let jira: FakeJira;
let granted: Set<Permission>;

function handlers() {
  const deps: ResolverDeps = {
    repo,
    jira: jira as never,
    now: () => NOW,
    userHas: async (perms) => Object.fromEntries(perms.map((p) => [p, granted.has(p)])) as Record<Permission, boolean>,
    intakeBaseUrl: async () => 'https://example.test/x1/abc',
    enqueueReport: async () => {},
    log: () => {},
  };
  const h = resolverHandlers(deps, () => 'acc-lead');
  // Call through guard() exactly like the Forge entry point does.
  return new Proxy(h, {
    get: (t, k: string) => (payload?: unknown) => guard(deps, k, () => (t as Record<string, (p: unknown) => Promise<unknown>>)[k]!(payload)),
  }) as unknown as Record<keyof typeof h, (p?: unknown) => Promise<{ ok: boolean; data?: unknown; error?: string }>>;
}

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeJira();
  granted = new Set();
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'T'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  // One high risk: a potentially fatal report.
  await fileQrReport(repo, jira, { id: '1', text: 'fatal', createdAt: '2026-11-12T09:00:00.000Z' });
  await processReport({ repo, jira, now: () => NOW, llm: scriptedLlm({ fatal: { severity: 5, confidence: 0.95 } }) }, '1');
});

describe('who can see what', () => {
  it('hides sites and risks from users without access, with one generic message', async () => {
    const h = handlers();
    expect(await h.radar({ siteId: SITE.id })).toEqual({ ok: false, error: NO_ACCESS });
    expect(await h.radar({ siteId: 'does-not-exist' })).toEqual({ ok: false, error: NO_ACCESS });
    expect(await h.riskStory({ clusterId: 'rc-1' })).toEqual({ ok: false, error: NO_ACCESS });
    expect(await h.riskStory({ clusterId: 'rc-999' })).toEqual({ ok: false, error: NO_ACCESS });
    expect(((await h.bootstrap()).data as { sites: unknown[] }).sites).toHaveLength(0);
  });

  it('lets browsers see the radar but keeps raw report text for agents (edit permission)', async () => {
    granted = new Set(['BROWSE_PROJECTS']);
    const h = handlers();
    expect((await h.radar({ siteId: SITE.id })).ok).toBe(true);
    expect((await h.riskStory({ clusterId: 'rc-1' })).ok).toBe(false);
    granted.add('EDIT_ISSUES');
    expect((await h.riskStory({ clusterId: 'rc-1' })).ok).toBe(true);
  });
});

describe('who can act', () => {
  it('needs create permission to start a fix', async () => {
    granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    const h = handlers();
    expect((await h.startFix({ clusterId: 'rc-1' })).ok).toBe(false);
    expect(jira.created).toHaveLength(0);
    granted.add('CREATE_ISSUES');
    expect((await h.startFix({ clusterId: 'rc-1' })).ok).toBe(true);
  });

  it('records that a person acted, never which Atlassian account', async () => {
    granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES', 'CREATE_ISSUES']);
    expect((await handlers().startFix({ clusterId: 'rc-1' })).ok).toBe(true);
    const events = await repo.listEvents('rc-1');
    expect(events.at(-1)).toMatchObject({ kind: 'fix_started', actor: 'user' });
    expect(JSON.stringify(events)).not.toContain('acc-lead');
  });

  it('only lets project admins dismiss a high risk', async () => {
    granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES']);
    const h = handlers();
    const denied = await h.dismiss({ clusterId: 'rc-1', reason: 'Not real' });
    expect(denied).toEqual({ ok: false, error: 'Only admins of SAFE can do this for a high risk.' });
    granted.add('ADMINISTER_PROJECTS');
    expect((await h.dismiss({ clusterId: 'rc-1', reason: 'Not real' })).ok).toBe(true);
  });
});

describe('admin-only settings', () => {
  it('keeps QR links, settings and demo tools away from non-admins, and never returns the token', async () => {
    granted = new Set(['BROWSE_PROJECTS', 'EDIT_ISSUES', 'CREATE_ISSUES', 'ADMINISTER_PROJECTS']);
    const h = handlers();
    for (const call of [() => h.qrCodes({ siteId: SITE.id }), () => h.siteSettings({ siteId: SITE.id }), () => h.rotateToken({ siteId: SITE.id }), () => h.removeDemo({ siteId: SITE.id })]) {
      expect(await call()).toEqual({ ok: false, error: 'Only Jira admins can change site settings.' });
    }
    granted.add('ADMINISTER');
    const settings = await h.siteSettings({ siteId: SITE.id });
    expect(settings.ok).toBe(true);
    expect(JSON.stringify(settings.data)).not.toContain('T'.repeat(32));
    expect((await h.removeDemo({ siteId: SITE.id })).error).toBe('Only demo sites can be removed here.');
  });

  it('rejects malformed input without leaking details', async () => {
    granted = new Set(['ADMINISTER']);
    const h = handlers();
    expect(await h.riskStory({ clusterId: 42 })).toEqual({ ok: false, error: 'Some details are missing or invalid.' });
  });
});
