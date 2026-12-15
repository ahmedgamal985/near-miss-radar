import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { ConflictError } from '../src/backend/db/repo';
import { reporterKey } from '../src/backend/intake/submission';
import { FIX_TASK_LABEL, MAX_ADJUDICATIONS, processReport, type PipelineDeps } from '../src/backend/pipeline/processReport';
import { SITE, dubai } from './fixtures';
import { FakeJira, fileQrReport, scriptedLlm } from './helpers';

let repo: MemoryRepo;
let jira: FakeJira;
let deps: PipelineDeps;
const NOW = new Date(dubai('2026-11-11T10:06:00'));

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeJira();
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'x'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  deps = {
    repo,
    jira,
    now: () => NOW,
    llm: scriptedLlm({
      'بتتهز': { severity: 3, objectDetail: 'scaffold shaking', detectedLanguage: 'Arabic' },
      'کیل': { category: 'struck_by', severity: 3, objectDetail: 'nail on scaffold', detectedLanguage: 'Urdu' },
      'photo only': { severity: 4, objectDetail: 'cracked plank on scaffold', confidence: 0.85 },
      'hello test': { isHazard: false, summary: 'Not a hazard.' },
      'cable': { category: 'electrical', object: 'cable', objectDetail: 'exposed cable', severity: 4 },
    }),
  };
});

describe('processReport: the Gate 4 story end to end', () => {
  it('analyzes, links three reports in three languages, and escalates', async () => {
    await fileQrReport(repo, jira, { id: '1', createdAt: dubai('2026-11-08T07:10:00'), device: 'rami', anonymous: false, text: 'السقالة عند البوابة ٤ بتتهز' });
    await fileQrReport(repo, jira, { id: '2', createdAt: dubai('2026-11-10T23:40:00'), device: 'imran', anonymous: false, hazardHint: null, text: 'سہارے سے کیل باہر ہے' });
    await fileQrReport(repo, jira, { id: '3', createdAt: dubai('2026-11-11T10:05:00'), device: 'anon-phone', hasPhoto: true, trackingCode: 'K7Q2M9', text: 'photo only' });

    expect(await processReport(deps, '1')).toMatchObject({ kind: 'processed', event: { kind: 'created' }, analysisSource: 'ai' });
    expect(await processReport(deps, '2')).toMatchObject({ kind: 'processed', event: { kind: 'joined' } });
    expect(await processReport(deps, '3')).toMatchObject({ kind: 'processed', event: { kind: 'joined', escalated: true, level: 'high' } });

    const stored = (await repo.getCluster('rc-1'))!;
    expect(stored.cluster.reportIds).toEqual(['1', '2', '3']);
    const r3 = (await repo.getReport('3'))!;
    expect(r3).toMatchObject({ trackingCode: 'K7Q2M9', channel: 'qr', clusterId: 'rc-1' });
    expect(r3.report.reporterRef).toBe('qr:anon-phone');
    expect((await repo.listEvents('rc-1')).map((e) => e.kind)).toEqual(['created', 'joined', 'joined', 'escalated']);
  });

  it('is idempotent when the queue delivers the same event twice', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'السقالة بتتهز' });
    await processReport(deps, '1');
    expect(await processReport(deps, '1')).toEqual({ kind: 'already_processed', clusterId: 'rc-1' });
    expect((await repo.getCluster('rc-1'))!.version).toBe(1);
  });

  it('reuses a saved analysis on retry instead of calling the AI again', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'السقالة بتتهز' });
    const llm = scriptedLlm({ 'بتتهز': { severity: 3 } });
    deps.llm = llm;
    const realSave = repo.saveCluster.bind(repo);
    repo.saveCluster = async () => {
      throw new Error('database down');
    };
    await expect(processReport(deps, '1')).rejects.toThrow('database down');
    const callsAfterFirst = llm.calls.length;
    repo.saveCluster = realSave;
    await processReport(deps, '1');
    expect(llm.calls.length).toBe(callsAfterFirst);
    expect((await repo.getReport('1'))!.clusterId).toBe('rc-1');
  });
});

describe('processReport: trust model', () => {
  it('ignores a forged intake property on an issue that has no QR record', async () => {
    jira.add({
      id: '50',
      reporterAccountId: 'mallory',
      summary: 'Exposed cable at gate 4',
      // A forged property can contain anything; the app must ignore it.
      intake: { siteId: SITE.id, zoneId: 'crane', hazardHint: 'fall', trackingCode: 'AAAAAA', anonymous: true, hasPhoto: true, channel: 'qr', text: 'hello test', reporterKey: 'fake-person-1' } as never,
    });
    expect(await processReport(deps, '50')).toMatchObject({ kind: 'processed', event: { kind: 'created' } });
    const rec = (await repo.getReport('50'))!;
    expect(rec.channel).toBe('portal');
    expect(rec.report.reporterRef).toBe(`user:${reporterKey('mallory', 'x'.repeat(32))}`);
    expect(rec.report.anonymous).toBe(false);
    expect(rec.report.hasPhoto).toBe(false);
    expect(rec.trackingCode).toBeNull();
    expect(rec.originalText).toContain('Exposed cable');
    expect(rec.report.zoneId).toBe('gate-4'); // from the visible text, not the forged zone
  });

  it('ignores missing issues, other projects and our own fix tasks', async () => {
    expect(await processReport(deps, 'nope')).toEqual({ kind: 'ignored', reason: 'issue_not_found' });
    jira.add({ id: '9', projectKey: 'OTHER' });
    expect(await processReport(deps, '9')).toEqual({ kind: 'ignored', reason: 'not_a_safety_project' });
    jira.add({ id: '10', issueTypeName: 'Task', labels: [FIX_TASK_LABEL] });
    expect(await processReport(deps, '10')).toEqual({ kind: 'ignored', reason: 'not_a_report' });
  });

  it('rejects a QR record whose issue was moved to another project', async () => {
    await fileQrReport(repo, jira, { id: '11', text: 'cable', projectKey: 'OTHER' });
    expect(await processReport(deps, '11')).toEqual({ kind: 'ignored', reason: 'not_a_safety_project' });
  });
});

describe('processReport: filtering and fallbacks', () => {
  it('stores non-hazards without creating a risk story, and does not reprocess them', async () => {
    await fileQrReport(repo, jira, { id: '12', text: 'hello test' });
    expect(await processReport(deps, '12')).toMatchObject({ kind: 'processed', event: { kind: 'not_a_hazard' }, cluster: null });
    expect(repo.clusters.size).toBe(0);
    expect(await processReport(deps, '12')).toEqual({ kind: 'already_processed', clusterId: null });
  });

  it('handles portal requests, reading the zone from the text', async () => {
    jira.add({ id: '13', summary: 'Exposed cable', descriptionText: 'Bare cable hanging near gate 4 entrance' });
    expect(await processReport(deps, '13')).toMatchObject({ kind: 'processed', event: { kind: 'created' } });
    const rec = (await repo.getReport('13'))!;
    expect(rec).toMatchObject({ channel: 'portal' });
    expect(rec.report.zoneId).toBe('gate-4');
    expect(rec.report.reporterRef).toBe(`user:${reporterKey('acc-1', 'x'.repeat(32))}`);
    // No Atlassian account id is stored, only a per-site hash of it.
    expect(JSON.stringify(rec)).not.toContain('acc-1');
  });

  it('keeps working when the AI is down', async () => {
    deps.llm = { chat: async () => { throw new Error('LLM unavailable'); } };
    await fileQrReport(repo, jira, { id: '14', text: 'السقالة عند البوابة ٤ بتتهز' });
    expect(await processReport(deps, '14')).toMatchObject({ kind: 'processed', analysisSource: 'fallback', event: { kind: 'created' } });
    expect((await repo.getReport('14'))!.report.analysis.object).toBe('scaffold');
  });

  it('skips the AI when the daily budget is used up, but still files the report', async () => {
    const llm = scriptedLlm({});
    deps.llm = llm;
    deps.allowLlm = async () => false;
    await fileQrReport(repo, jira, { id: '15', text: 'السقالة بتتهز' });
    expect(await processReport(deps, '15')).toMatchObject({ kind: 'processed', analysisSource: 'fallback', analysisError: 'daily AI budget reached' });
    expect(llm.calls).toHaveLength(0);
  });

  it('counts a Jira attachment as photo evidence', async () => {
    await fileQrReport(repo, jira, { id: '16', text: 'السقالة بتتهز' });
    const issue = jira.issues.get('16')!;
    jira.issues.set('16', { ...issue, attachmentCount: 2 });
    await processReport(deps, '16');
    expect((await repo.getReport('16'))!.report.hasPhoto).toBe(true);
  });
});

describe('processReport: concurrency', () => {
  it('retries when another worker changed the cluster at the same time', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'السقالة بتتهز' });
    await fileQrReport(repo, jira, { id: '2', device: 'other', text: 'السقالة بتتهز' });
    await processReport(deps, '1');
    const original = repo.saveCluster.bind(repo);
    let failures = 1;
    repo.saveCluster = async (c, v) => {
      if (failures-- > 0) throw new ConflictError('simulated race');
      return original(c, v);
    };
    expect(await processReport(deps, '2')).toMatchObject({ kind: 'processed', event: { kind: 'joined' } });
    expect((await repo.getCluster('rc-1'))!.cluster.reportIds).toEqual(['1', '2']);
  });

  it('gives up after repeated conflicts instead of looping forever', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'السقالة بتتهز' });
    repo.saveCluster = async () => { throw new ConflictError('always'); };
    await expect(processReport(deps, '1')).rejects.toThrow(ConflictError);
  });
});

describe('processReport: AI adjudication', () => {
  it('asks the AI about borderline matches and follows its verdict', async () => {
    deps.llm = scriptedLlm({ first: { object: 'scaffold' }, second: { object: 'floor_opening', objectDetail: 'hole next to scaffold' } }, true);
    await fileQrReport(repo, jira, { id: '1', text: 'first' });
    await fileQrReport(repo, jira, { id: '2', device: 'other', text: 'second' });
    await processReport(deps, '1');
    expect(await processReport(deps, '2')).toMatchObject({ event: { kind: 'joined' } });
    expect((deps.llm as ReturnType<typeof scriptedLlm>).calls).toContain('record_verdict');
  });

  it(`asks about at most ${MAX_ADJUDICATIONS} candidate stories per report`, async () => {
    const objects = ['scaffold', 'ladder', 'roof_edge', 'harness', 'guardrail'] as const;
    const byText: Record<string, object> = {};
    objects.forEach((o, i) => (byText[`seed-${i}`] = { object: o, objectDetail: `${o} ${i}`, category: 'fall' }));
    byText.newcomer = { object: 'floor_opening', objectDetail: 'hole', category: 'fall' };
    deps.llm = scriptedLlm(byText as never, false);
    for (let i = 0; i < objects.length; i++) {
      await fileQrReport(repo, jira, { id: `s${i}`, device: `p${i}`, text: `seed-${i}` });
      await processReport(deps, `s${i}`);
    }
    await fileQrReport(repo, jira, { id: 'n', device: 'pn', text: 'newcomer' });
    const llm = deps.llm as ReturnType<typeof scriptedLlm>;
    const before = llm.calls.filter((c) => c === 'record_verdict').length;
    await processReport(deps, 'n');
    const asked = llm.calls.filter((c) => c === 'record_verdict').length - before;
    expect(asked).toBeLessThanOrEqual(MAX_ADJUDICATIONS);
  });
});
