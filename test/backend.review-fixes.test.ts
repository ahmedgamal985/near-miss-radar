import { beforeEach, describe, expect, it } from 'vitest';
import { onIssueDeleted, startFixForCluster, syncFixTask } from '../src/backend/actions/riskActions';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { ConflictError } from '../src/backend/db/repo';
import { processReport, type PipelineDeps } from '../src/backend/pipeline/processReport';
import { claimSlots, type SlotStore } from '../src/backend/platform';
import { requeuePending } from '../src/backend/sweep';
import { buildRadar } from '../src/backend/views';
import { resolveCluster } from '../src/core/clustering';
import { assessRisk, independentGroups } from '../src/core/risk';
import { SITE } from './fixtures';
import { FakeJira, fileQrReport, scriptedLlm } from './helpers';
import { report } from './fixtures';

let repo: MemoryRepo;
let jira: FakeJira;
let deps: PipelineDeps;
const day = (n: number, h = 8) => new Date(Date.UTC(2026, 10, 1 + n, h)).toISOString();

beforeEach(async () => {
  repo = new MemoryRepo();
  jira = new FakeJira();
  await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'x'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  deps = { repo, jira, now: () => new Date(day(40)), llm: scriptedLlm({ scaffold: { severity: 3 } }) };
});

describe('crash between placing a report and saving its link', () => {
  it('keeps the risk link when the queue retries', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'scaffold', createdAt: day(39) });
    const realSave = repo.saveReport.bind(repo);
    let calls = 0;
    // Fail the second save (the one that records the cluster link).
    repo.saveReport = async (r) => {
      if (++calls === 2) throw new Error('crashed');
      return realSave(r);
    };
    await expect(processReport(deps, '1')).rejects.toThrow('crashed');
    repo.saveReport = realSave;
    await processReport(deps, '1');
    expect((await repo.getReport('1'))!.clusterId).toBe('rc-1');
  });
});

describe('a hazard that comes back after a fix', () => {
  it('reopens the old story as "recurred" even when the old reports are more than 14 days old (window counts from the fix)', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'scaffold', createdAt: day(0) });
    deps.now = () => new Date(day(1));
    await processReport(deps, '1');
    const stored = (await repo.getCluster('rc-1'))!;
    await repo.saveCluster(resolveCluster(stored.cluster, new Date(day(3))), stored.version);

    await fileQrReport(repo, jira, { id: '2', text: 'scaffold', createdAt: day(15), device: 'someone-else' });
    deps.now = () => new Date(day(15, 9));
    const out = await processReport(deps, '2');
    expect(out).toMatchObject({ kind: 'processed', event: { kind: 'joined', recurred: true } });
  });
});

describe('fix tasks that disappear', () => {
  async function fixing() {
    await fileQrReport(repo, jira, { id: '1', text: 'scaffold', createdAt: day(39) });
    await processReport(deps, '1');
    return (await startFixForCluster(deps, 'rc-1', 'lead')).fixIssueKey;
  }

  it('puts the risk back to open when the fix task is deleted', async () => {
    const key = await fixing();
    const task = jira.issues.get(key)!;
    expect(await onIssueDeleted(deps, task.id, key)).toBe('fix_reopened');
    expect((await repo.getCluster('rc-1'))!.cluster).toMatchObject({ status: 'open', fixIssueKey: null });
  });

  it('notices a deleted fix task during sync too', async () => {
    const key = await fixing();
    const task = jira.issues.get(key)!;
    jira.issues.delete(task.id);
    jira.issues.delete(key);
    await syncFixTask(deps, 'rc-1');
    expect((await repo.getCluster('rc-1'))!.cluster.status).toBe('open');
  });

  it('links the fix task even if a report joined at the same moment (no orphan tasks)', async () => {
    await fileQrReport(repo, jira, { id: '1', text: 'scaffold', createdAt: day(39) });
    await processReport(deps, '1');
    const realSave = repo.saveCluster.bind(repo);
    let first = true;
    repo.saveCluster = async (c, v) => {
      if (first) {
        first = false;
        // Simulate the pipeline bumping the version just before us.
        const cur = (await repo.getCluster(c.id))!;
        await realSave(cur.cluster, cur.version);
        throw new ConflictError('report joined');
      }
      return realSave(c, v);
    };
    const { fixIssueKey } = await startFixForCluster(deps, 'rc-1', 'lead');
    expect(jira.created).toHaveLength(1);
    expect((await repo.getCluster('rc-1'))!.cluster.fixIssueKey).toBe(fixIssueKey);
  });
});

describe('one person with several phones', () => {
  it('counts QR reports from different phones within an hour as one reporter', () => {
    const burst = [0, 10, 20].map((m, i) =>
      report({ reporterRef: `qr:phone-${i}`, createdAt: new Date(Date.UTC(2026, 10, 10, 8, m)).toISOString() }),
    );
    const groups = independentGroups(burst);
    expect(new Set(groups.values()).size).toBe(1);
    const risk = assessRisk(SITE, burst, new Date(Date.UTC(2026, 10, 10, 9)));
    expect(risk.factors.map((f) => f.code)).not.toContain('independent_reporters');
  });
  it('still counts reports hours apart, and named reporters, as different people', () => {
    const spread = [
      report({ reporterRef: 'qr:a', createdAt: day(1, 6) }),
      report({ reporterRef: 'qr:b', createdAt: day(1, 15) }),
      report({ reporterRef: 'user:rami', createdAt: day(1, 15) }),
    ];
    expect(new Set(independentGroups(spread).values()).size).toBe(3);
  });
});

describe('atomic slot counter', () => {
  function memoryStore(): SlotStore & { slots: Set<string> } {
    const slots = new Set<string>();
    const hints = new Map<string, number>();
    return {
      slots,
      getHint: async (k) => hints.get(k),
      setHint: async (k, v) => void hints.set(k, v),
      claim: async (k) => (slots.has(k) ? false : (slots.add(k), true)),
    };
  }
  it('never allows more than the limit, even for concurrent requests', async () => {
    const store = memoryStore();
    const results = await Promise.all(Array.from({ length: 20 }, () => claimSlots(store, 'site:x:1', 1, 5)));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(store.slots.size).toBe(5);
  });
});

describe('scale and housekeeping', () => {
  it('keeps every open risk on the radar no matter how much history there is', async () => {
    for (let i = 0; i < 600; i++) {
      const c = {
        id: `old-${i}`, siteId: SITE.id, zoneId: 'gate-4', category: 'fall' as const, object: 'scaffold' as const,
        reportIds: [], status: 'resolved' as const, firstSeen: day(0), lastSeen: day(1), fixIssueKey: null,
        closedAt: day(2), dismissReason: null, recurred: false, scoringSince: null, risk: { score: 99, level: 'high' as const, factors: [] },
      };
      await repo.saveCluster(c, 0);
    }
    await fileQrReport(repo, jira, { id: '1', text: 'mild', createdAt: day(39) });
    deps.llm = scriptedLlm({ mild: { severity: 1, object: 'floor_surface', category: 'slip_trip' } });
    await processReport(deps, '1');
    const radar = (await buildRadar(repo, SITE.id, new Date(day(40))))!;
    expect(radar.risks.map((r) => r.id)).toContain('rc-1');
  });

  it('re-queues reports stuck in pending', async () => {
    await fileQrReport(repo, jira, { id: '7', text: 'scaffold', createdAt: day(39) });
    const queued: string[] = [];
    expect(await requeuePending(repo, async (id) => void queued.push(id), new Date(day(40)))).toBe(1);
    expect(queued).toEqual(['7']);
  });
});

describe('reporter label', () => {
  it('explains when reports from several phones are counted once', () => {
    const reports = [
      report({ reporterRef: 'user:rami', createdAt: day(1, 6) }),
      report({ reporterRef: 'qr:a', createdAt: day(3, 8) }),
      report({ reporterRef: 'qr:b', createdAt: day(3, 8) }),
    ];
    const f = assessRisk(SITE, reports, new Date(day(3, 9))).factors.find((x) => x.code === 'independent_reporters')!;
    expect(f.label).toBe('3 people reported it (2 counted as independent)');
  });
});
