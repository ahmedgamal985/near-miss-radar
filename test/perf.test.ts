import { describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { processReport } from '../src/backend/pipeline/processReport';
import { buildBriefing, buildRadar } from '../src/backend/views';
import { assessRisk } from '../src/core/risk';
import { HAZARD_CATEGORIES, HAZARD_OBJECTS, type HazardAnalysis, type Site } from '../src/core/types';
import type { LlmPort } from '../src/backend/ai/llm';
import { FakeJira, fileQrReport, toolResponse } from './helpers';
import { analysis } from './fixtures';

const SITE: Site = {
  id: 'big',
  name: 'Big site',
  timeZone: 'Asia/Dubai',
  zones: Array.from({ length: 6 }, (_, i) => ({ id: `z${i}`, name: `Zone ${i}`, aliases: [] })),
  shifts: [
    { id: 'm', name: 'Morning', startHour: 6 },
    { id: 'e', name: 'Evening', startHour: 14 },
    { id: 'n', name: 'Night', startHour: 22 },
  ],
};

/** Deterministic pseudo-random so the test is repeatable. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('load: 1,500 reports over 30 days', () => {
  it('processes every report quickly and keeps all invariants', async () => {
    const repo = new MemoryRepo();
    const jira = new FakeJira();
    await repo.saveSite({ site: SITE, projectKey: 'SAFE', intakeToken: 'x'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });

    const rand = rng(42);
    const answers = new Map<string, HazardAnalysis>();
    // The "AI" answers from a table filled while generating the reports.
    const llm: LlmPort = {
      async chat(prompt) {
        const tool = (prompt.tool_choice as { function: { name: string } }).function.name;
        if (tool === 'record_verdict') return toolResponse(tool, { sameHazard: rand() < 0.3, reason: 'x' });
        const key = /<report>\n(R\d+)/.exec(String(prompt.messages[1]!.content))?.[1] ?? '';
        return toolResponse(tool, answers.get(key) ?? analysis());
      },
    };

    const start = new Date('2026-10-01T00:00:00Z').getTime();
    const N = 1500;
    for (let i = 0; i < N; i++) {
      const id = `R${i}`;
      const zone = `z${Math.floor(rand() * 6)}`;
      const created = new Date(start + Math.floor((i / N) * 30 * 86_400_000)).toISOString();
      answers.set(id, analysis({
        category: HAZARD_CATEGORIES[Math.floor(rand() * 4)]!,
        object: HAZARD_OBJECTS[Math.floor(rand() * 8)]!,
        objectDetail: '',
        severity: (1 + Math.floor(rand() * 5)) as 1 | 2 | 3 | 4 | 5,
        isHazard: rand() > 0.05,
        confidence: 0.6 + rand() * 0.4,
      }));
      await fileQrReport(repo, jira, { id, text: id, siteId: SITE.id, zoneId: zone, createdAt: created, device: `p${Math.floor(rand() * 200)}` });
    }

    const now = new Date(start + 30 * 86_400_000);
    const t0 = performance.now();
    for (let i = 0; i < N; i++) await processReport({ repo, jira, llm, now: () => now }, `R${i}`);
    const perReportMs = (performance.now() - t0) / N;

    const t1 = performance.now();
    const radar = (await buildRadar(repo, SITE.id, now))!;
    await buildBriefing(repo, SITE.id, now);
    const viewMs = performance.now() - t1;

    // Speed (engine only; real Forge adds network time).
    expect(perReportMs).toBeLessThan(25);
    expect(viewMs).toBeLessThan(1500);

    // Invariants across every cluster.
    const all = [...repo.clusters.values()].map((s) => s.cluster);
    expect(all.length).toBeGreaterThan(0);
    const assigned = new Set<string>();
    for (const c of all) {
      expect(c.risk.score).toBeGreaterThanOrEqual(0);
      expect(c.risk.score).toBeLessThanOrEqual(100);
      expect(c.risk.factors.reduce((s, f) => s + f.points, 0)).toBe(c.risk.score);
      expect(c.risk.factors.every((f) => f.points > 0)).toBe(true);
      const zones = new Set(c.reportIds.map((id) => repo.reports.get(id)!.report.zoneId));
      expect(zones.size).toBe(1); // never linked across zones
      for (const id of c.reportIds) {
        expect(assigned.has(id)).toBe(false); // a report is in exactly one story
        assigned.add(id);
        expect(repo.reports.get(id)!.clusterId).toBe(c.id);
      }
    }
    const hazards = [...repo.reports.values()].filter((r) => r.report.analysis.isHazard);
    expect(assigned.size).toBe(hazards.length);
    expect(radar.kpis.reports7d).toBeGreaterThan(0);
    expect(radar.risks.length).toBeLessThanOrEqual(all.length);
  }, 120_000);

  it('scores a 300-report story in a few milliseconds', () => {
    const reports = Array.from({ length: 300 }, (_, i) => ({
      id: `x${i}`, siteId: SITE.id, zoneId: 'z0', createdAt: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000).toISOString(),
      reporterRef: `p${i % 40}`, anonymous: false, hasPhoto: i % 7 === 0, analysis: analysis({ severity: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5 }),
    }));
    const t = performance.now();
    const risk = assessRisk(SITE, reports, new Date(Date.UTC(2026, 10, 14)));
    expect(performance.now() - t).toBeLessThan(50);
    expect(risk.score).toBeLessThanOrEqual(100);
  });
});
