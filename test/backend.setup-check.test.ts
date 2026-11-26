import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import type { SiteRecord } from '../src/backend/db/repo';
import { runSetupCheck, type SetupPort } from '../src/backend/setupCheck';
import { SITE } from './fixtures';
import { FakeJira, fileQrReport } from './helpers';

const NOW = new Date('2026-11-24T10:00:00Z');
let repo: MemoryRepo;
let rec: SiteRecord;

function port(over: Partial<SetupPort> = {}): SetupPort {
  return {
    listServiceDesks: async () => [{ id: '1', projectKey: 'SAFE' }],
    listRequestTypes: async () => [{ id: '10', name: 'Report a hazard' }],
    requestTypeExtraRequiredFields: async () => [],
    projectIssueTypes: async () => ['Task', 'Report a hazard'],
    listResolutions: async () => ['Done', "Won't Do"],
    ...over,
  };
}

beforeEach(async () => {
  repo = new MemoryRepo();
  rec = { site: SITE, projectKey: 'SAFE', intakeToken: 'x'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false };
  await repo.saveSite(rec);
});

const status = (c: Awaited<ReturnType<typeof runSetupCheck>>, id: string) => c.items.find((i) => i.id === id)?.status;

describe('setup check', () => {
  it('is all clear on a healthy site', async () => {
    const c = await runSetupCheck(port(), repo, rec, NOW);
    expect(c.problems).toBe(0);
    expect(['service-space', 'request-type', 'task-type', 'resolution', 'queue'].map((id) => status(c, id))).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  it('flags a request type with required fields a QR report cannot fill', async () => {
    const c = await runSetupCheck(port({ requestTypeExtraRequiredFields: async () => ['Which facility area?', 'When do you need a response?'] }), repo, rec, NOW);
    const item = c.items.find((i) => i.id === 'request-type')!;
    expect(item.status).toBe('error');
    expect(item.detail).toContain('Which facility area?');
    expect(item.fixPath).toContain('/request-types');
  });

  it('flags a missing Done resolution with a link to fix it', async () => {
    const c = await runSetupCheck(port({ listResolutions: async () => ["Won't Do"] }), repo, rec, NOW);
    const item = c.items.find((i) => i.id === 'resolution')!;
    expect(item.status).toBe('error');
    expect(item.fixPath).toBe('/secure/admin/ViewResolutions.jspa');
    expect(c.problems).toBe(1);
  });

  it('flags a deleted request type, a missing Task type and a vanished service space', async () => {
    expect(status(await runSetupCheck(port({ listRequestTypes: async () => [] }), repo, rec, NOW), 'request-type')).toBe('error');
    expect(status(await runSetupCheck(port({ projectIssueTypes: async () => ['Story'] }), repo, rec, NOW), 'task-type')).toBe('error');
    const gone = await runSetupCheck(port({ listServiceDesks: async () => [] }), repo, rec, NOW);
    expect(status(gone, 'service-space')).toBe('error');
  });

  it('treats a failing Jira call as a problem, never as all clear', async () => {
    const boom = async () => { throw new Error('403'); };
    const c = await runSetupCheck(port({ listResolutions: boom, projectIssueTypes: boom }), repo, rec, NOW);
    expect(status(c, 'resolution')).toBe('error');
    expect(status(c, 'task-type')).toBe('error');
  });

  it('warns about reports stuck before analysis', async () => {
    await fileQrReport(repo, new FakeJira(), { id: '1', text: 'scaffold', createdAt: '2026-11-24T09:00:00Z' });
    const c = await runSetupCheck(port(), repo, rec, NOW);
    expect(status(c, 'queue')).toBe('warn');
  });
});
