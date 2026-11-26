import { beforeEach, describe, expect, it } from 'vitest';
import {
  NEEDS_PHOTO_NOTE,
  NotFoundError,
  dismissRisk,
  onIssueUpdated,
  reopenRisk,
  startFixForCluster,
  syncFixTask,
  type ActionDeps,
} from '../src/backend/actions/riskActions';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { ConflictError } from '../src/backend/db/repo';
import { FIX_TASK_LABEL, processReport } from '../src/backend/pipeline/processReport';
import { TransitionError } from '../src/core/clustering';
import { recommendedAction, riskTitle } from '../src/core/recommend';
import { SITE, dubai } from './fixtures';
import { FakeJira, fileQrReport, scriptedLlm } from './helpers';

let repo: MemoryRepo;
let jira: FakeJira;
let deps: ActionDeps;
const NOW = new Date(dubai('2026-11-11T12:00:00'));

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeJira();
  deps = { repo, jira, now: () => NOW };
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'x'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  const llm = scriptedLlm({ scaffold: { severity: 4 } });
  jira.add({ id: '1', reporterAccountId: 'rami', summary: 'Scaffold at gate 4', descriptionText: 'scaffold shaking at gate 4' });
  await fileQrReport(repo, jira, { id: '2', text: 'scaffold shaking', trackingCode: 'K7Q2M9' });
  await processReport({ repo, jira, llm, now: () => NOW }, '1');
  await processReport({ repo, jira, llm, now: () => NOW }, '2');
});

describe('startFixForCluster', () => {
  it('creates one labelled, linked fix task and moves the risk to fixing', async () => {
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead-1');
    expect(jira.created).toHaveLength(1);
    const task = jira.created[0]!;
    expect(task.labels).toEqual([FIX_TASK_LABEL]);
    expect(task.relatesTo).toEqual(['SAFE-1', 'SAFE-2']);
    expect(task.summary).toBe(`Fix: ${riskTitle(SITE, { object: 'scaffold', category: 'fall', zoneId: 'gate-4' })}`);
    expect(task.descriptionText).toContain(recommendedAction({ object: 'scaffold', category: 'fall' }));
    expect(task.descriptionText).toContain('Attach a photo');
    const c = (await repo.getCluster('rc-1'))!.cluster;
    expect(c).toMatchObject({ status: 'fixing', fixIssueKey });
    expect(jira.internal.filter((n) => n.text.includes(fixIssueKey))).toHaveLength(2);
    expect((await repo.listEvents('rc-1')).at(-1)).toMatchObject({ kind: 'fix_started', actor: 'lead-1' });
  });

  it('returns the existing task when clicked twice', async () => {
    const a = await startFixForCluster(deps, 'rc-1', 'lead-1');
    const b = await startFixForCluster(deps, 'rc-1', 'lead-1');
    expect(b).toEqual(a);
    expect(jira.created).toHaveLength(1);
  });

  it('keeps the first task when two people click at the same moment', async () => {
    const original = repo.saveCluster.bind(repo);
    repo.saveCluster = async (c, v) => {
      // Simulate the other click landing first.
      await original({ ...c, fixIssueKey: 'SAFE-OTHER', status: 'fixing' }, v);
      throw new ConflictError('race');
    };
    const out = await startFixForCluster(deps, 'rc-1', 'lead-2');
    expect(out.fixIssueKey).toBe('SAFE-OTHER');
    expect(jira.internal.at(-1)!.text).toContain('Duplicate of SAFE-OTHER');
  });

  it('rejects unknown and closed risks', async () => {
    await expect(startFixForCluster(deps, 'missing', 'x')).rejects.toThrow(NotFoundError);
    await dismissRisk(deps, 'rc-1', 'Already barricaded', 'lead-1');
    await expect(startFixForCluster(deps, 'rc-1', 'x')).rejects.toThrow(TransitionError);
  });
});

describe('onIssueUpdated', () => {
  it('resolves the risk when the fix task is done and thanks the right people the right way', async () => {
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead-1');
    const task = (await jira.getIssue(fixIssueKey))!;
    expect(await onIssueUpdated(deps, { ...task, statusCategory: 'indeterminate' })).toBe('ignored');
    expect(await onIssueUpdated(deps, { ...task, statusCategory: 'done', attachmentCount: 1 })).toBe('resolved');

    const c = (await repo.getCluster('rc-1'))!.cluster;
    expect(c.status).toBe('resolved');
    expect(c.closedAt).toBe(NOW.toISOString());
    expect(jira.publicReplies).toEqual([{ key: 'SAFE-1', text: expect.stringContaining('Gate 4') }]);
    expect(jira.internal.some((n) => n.key === 'SAFE-2' && n.text.includes('tracking page'))).toBe(true);
    expect((await repo.listEvents('rc-1')).at(-1)).toMatchObject({ kind: 'resolved', detail: { photoAttached: true } });
  });

  it('is a no-op for repeated deliveries and unrelated issues', async () => {
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead-1');
    const task = { ...(await jira.getIssue(fixIssueKey))!, statusCategory: 'done' as const, attachmentCount: 1 };
    await onIssueUpdated(deps, task);
    expect(await onIssueUpdated(deps, task)).toBe('ignored');
    expect(jira.publicReplies).toHaveLength(1);
    expect(await onIssueUpdated(deps, { ...(await jira.getIssue('1'))!, statusCategory: 'done' })).toBe('ignored');
  });
});

describe('photo gate', () => {
  it('keeps the risk open when the fix task is Done without a photo, then closes it once a photo is attached', async () => {
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead-1');
    const task = (await jira.getIssue(fixIssueKey))!;
    expect(await onIssueUpdated(deps, { ...task, statusCategory: 'done', attachmentCount: 0 })).toBe('needs_photo');
    expect((await repo.getCluster('rc-1'))!.cluster.status).toBe('fixing');
    expect(jira.internal.at(-1)).toEqual({ key: fixIssueKey, text: NEEDS_PHOTO_NOTE });
    expect(jira.publicReplies).toHaveLength(0);
    expect(await onIssueUpdated(deps, { ...task, statusCategory: 'done', attachmentCount: 1 })).toBe('resolved');
    expect((await repo.getCluster('rc-1'))!.cluster.status).toBe('resolved');
  });
});

describe('syncFixTask and the fix sweep', () => {
  it('resolves a risk when its task is Done with a photo even if no event arrived', async () => {
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead-1');
    expect(await syncFixTask(deps, 'rc-1')).toBe('ignored'); // still open in Jira
    const task = (await jira.getIssue(fixIssueKey))!;
    const done = { ...task, statusCategory: 'done' as const };
    jira.issues.set(task.id, done);
    jira.issues.set(task.key, done);
    expect(await syncFixTask(deps, 'rc-1')).toBe('needs_photo');
    const withPhoto = { ...done, attachmentCount: 1 };
    jira.issues.set(task.id, withPhoto);
    jira.issues.set(task.key, withPhoto);
    const { syncFixingRisks } = await import('../src/backend/sweep');
    expect(await syncFixingRisks(deps)).toEqual({ checked: 1, resolved: 1 });
    expect((await repo.getCluster('rc-1'))!.cluster.status).toBe('resolved');
    expect(await syncFixTask(deps, 'rc-1')).toBe('ignored');
  });
});

describe('onIssueDeleted', () => {
  it('removes a deleted report from its story, and deletes the story when it is the last one', async () => {
    const { onIssueDeleted } = await import('../src/backend/actions/riskActions');
    expect(await onIssueDeleted(deps, 'nope')).toBe('ignored');
    expect(await onIssueDeleted(deps, '2')).toBe('removed');
    expect(await repo.getReport('2')).toBeNull();
    expect((await repo.getCluster('rc-1'))!.cluster.reportIds).toEqual(['1']);
    expect(await onIssueDeleted(deps, '1')).toBe('removed');
    expect(await repo.getCluster('rc-1')).toBeNull();
    expect(await repo.listEvents('rc-1')).toEqual([]);
  });
});

describe('purgeOldReports', () => {
  it('deletes old reports unless their risk is still open', async () => {
    const { purgeOldReports } = await import('../src/backend/sweep');
    // Within a year of the last report nothing goes, even though the reports are old.
    expect(await purgeOldReports(repo, new Date('2027-03-01T00:00:00Z'))).toBe(0);
    await dismissRisk(deps, 'rc-1', 'Not a real hazard', 'lead');
    // A year after the risk was closed, its reports, the risk and its history go.
    expect(await purgeOldReports(repo, new Date('2027-11-01T00:00:00Z'))).toBe(0);
    expect(await purgeOldReports(repo, new Date('2028-01-01T00:00:00Z'))).toBe(2);
    expect(await repo.getCluster('rc-1')).toBeNull();
    expect(await repo.listEvents('rc-1')).toEqual([]);
  });

  it('also retires an open risk that has been silent for over a year', async () => {
    const { purgeOldReports } = await import('../src/backend/sweep');
    expect(await purgeOldReports(repo, new Date('2028-06-01T00:00:00Z'))).toBe(2);
    expect(await repo.getCluster('rc-1')).toBeNull();
  });
});

describe('dismiss and reopen', () => {
  it('requires a reason and records who did it', async () => {
    await expect(dismissRisk(deps, 'rc-1', '  ', 'lead-1')).rejects.toThrow(TransitionError);
    const d = await dismissRisk(deps, 'rc-1', 'Scaffold was already tagged out', 'lead-1');
    expect(d.status).toBe('dismissed');
    const r = await reopenRisk(deps, 'rc-1', 'lead-2');
    expect(r.status).toBe('open');
    const kinds = (await repo.listEvents('rc-1')).map((e) => `${e.kind}:${e.actor}`);
    expect(kinds).toContain('dismissed:lead-1');
    expect(kinds).toContain('reopened:lead-2');
  });
});
