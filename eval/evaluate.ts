import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import type { LlmPort } from '../src/backend/ai/llm';
import { processReport } from '../src/backend/pipeline/processReport';
import { FakeJira, fileQrReport, toolResponse } from '../test/helpers';
import { EVAL_REPORTS, EVAL_SITE, TRUTH, type EvalReport } from './dataset';

/**
 * Two honest conditions:
 * - "rules": the linking rules given a correct classification of each report (the model's job),
 *   with the borderline "same hazard?" check always answering "separate". This isolates the part
 *   of the app that decides which reports belong together, at its most cautious.
 * - "offline": the whole pipeline with the AI switched off, so the multilingual keyword fallback
 *   classifies every report. This is the worst case (AI down or over budget).
 */
export type EvalMode = 'rules' | 'offline' | 'ai';

/**
 * "ai": the whole pipeline with the real production model (Forge LLM). Responses were recorded
 * once through a temporary development-only proxy and are replayed from eval/llm-cassette.json,
 * so every test run reproduces the same real answers without calling the model.
 */
const CASSETTE = new URL('./llm-cassette.json', import.meta.url);
type Cassette = Record<string, unknown>;
export function loadCassette(): Cassette {
  return existsSync(CASSETTE) ? (JSON.parse(readFileSync(CASSETTE, 'utf8')) as Cassette) : {};
}
/** Recorded answers the last "ai" run used (lets the recorder drop stale ones). */
export const usedKeys = new Set<string>();
const promptKey = (prompt: unknown) => createHash('sha256').update(JSON.stringify(prompt)).digest('hex').slice(0, 32);

function recordedLlm(cassette: Cassette, counter: { adjudications: number; recorded: number; missing: number }): LlmPort {
  const url = process.env.EVAL_PROXY_URL;
  const token = process.env.EVAL_TOKEN;
  return {
    async chat(prompt) {
      const tool = (prompt.tool_choice as { function?: { name?: string } } | undefined)?.function?.name;
      if (tool === 'record_verdict') counter.adjudications++;
      const key = promptKey({ messages: prompt.messages, tools: prompt.tools, tool_choice: prompt.tool_choice });
      usedKeys.add(key);
      if (key in cassette) return cassette[key] as never;
      if (!url || !token) {
        counter.missing++;
        throw new Error('not recorded');
      }
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, prompt }) });
        if (res.ok) {
          const body = await res.json();
          cassette[key] = body;
          counter.recorded++;
          writeFileSync(CASSETTE, JSON.stringify(cassette, null, 1));
          return body as never;
        }
        if (attempt >= 3) throw new Error(`proxy ${res.status}: ${(await res.text()).slice(0, 200)}`);
        await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      }
    },
  };
}

export interface EvalResult {
  mode: EvalMode;
  reports: number;
  hazards: number;
  languages: Record<string, number>;
  /** Pairs of hazard reports: same predicted risk vs. same real hazard. */
  pairPrecision: number;
  pairRecall: number;
  /** Risk stories that mix two or more real hazards (the costly error). */
  wrongMerges: number;
  /** Real multi-report hazards split over more than one risk story. */
  splitHazards: number;
  /** Multi-report hazards reproduced exactly as one risk story. */
  exactStories: number;
  multiReportHazards: number;
  /** Non-hazards kept out of risk stories, and hazards that weren't dropped. */
  nonHazardsFiltered: number;
  nonHazards: number;
  hazardsKept: number;
  categoryAccuracy: number;
  objectAccuracy: number;
  /** Reports sent from the general poster whose place was read from the text correctly. */
  zoneFromText: number;
  zoneFromTextTotal: number;
  adjudications: number;
  /** "ai" mode: model calls with no recorded answer (they fall back to the keyword classifier). */
  aiCallsMissing: number;
  mergeDetails: string[];
}

const NOW = new Date('2026-11-20T08:00:00.000Z'); // 12:00 in Dubai

function localIso(daysAgo: number, hour: number): string {
  // Dubai is UTC+4 with no daylight saving.
  const d = new Date(NOW.getTime() - daysAgo * 86_400_000);
  d.setUTCHours(hour - 4, 0, 0, 0);
  return d.toISOString();
}

function oracleLlm(byText: Map<string, EvalReport>, counter: { adjudications: number }): LlmPort {
  return {
    async chat(prompt) {
      const tool = (prompt.tool_choice as { function: { name: string } }).function.name;
      if (tool === 'record_verdict') {
        counter.adjudications++;
        return toolResponse(tool, { sameHazard: false, reason: 'evaluation: always the cautious answer' });
      }
      const user = String(prompt.messages[1]!.content);
      const match = [...byText.keys()].filter((t) => user.includes(t)).sort((a, b) => b.length - a.length)[0];
      const rep = match ? byText.get(match)! : null;
      const truth = rep?.hazard ? TRUTH[rep.hazard]! : null;
      const zoneName = rep?.zone ? null : rep?.hazard ? EVAL_SITE.zones.find((z) => z.id === zoneOf(rep))?.name ?? '' : '';
      return toolResponse(
        tool,
        truth
          ? {
              isHazard: true,
              category: truth.category,
              object: truth.object,
              objectDetail: truth.detail,
              locationMention: zoneName ?? '',
              severity: truth.severity,
              summary: truth.detail,
              detectedLanguage: rep!.lang,
              confidence: 0.9,
            }
          : {
              isHazard: false,
              category: 'other',
              object: 'other',
              objectDetail: '',
              locationMention: '',
              severity: 1,
              summary: 'Not a safety hazard.',
              detectedLanguage: rep?.lang ?? 'English',
              confidence: 0.9,
            },
      );
    },
  };
}

/** The real zone of a report: the poster's, or the one written in the text (from its hazard). */
function zoneOf(rep: EvalReport): string | null {
  if (rep.zone) return rep.zone;
  const sibling = EVAL_REPORTS.find((x) => x.hazard === rep.hazard && x.zone);
  return sibling?.zone ?? null;
}

const offlineLlm: LlmPort = {
  async chat() {
    throw new Error('AI switched off for the evaluation');
  },
};

export async function runEval(mode: EvalMode): Promise<EvalResult> {
  const repo = new MemoryRepo();
  const jira = new FakeJira();
  await repo.saveSite({ site: EVAL_SITE, projectKey: 'SAFE', intakeToken: 'e'.repeat(32), serviceDeskId: '1', requestTypeId: '10', isDemo: false });
  const counter = { adjudications: 0, recorded: 0, missing: 0 };
  const llm =
    mode === 'rules' ? oracleLlm(new Map(EVAL_REPORTS.map((x) => [x.text, x])), counter) : mode === 'ai' ? recordedLlm(loadCassette(), counter) : offlineLlm;

  const ordered = EVAL_REPORTS.map((x, i) => ({ ...x, id: String(1000 + i), createdAt: localIso(x.daysAgo, x.hour) })).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  for (const rep of ordered) {
    await fileQrReport(repo, jira, {
      id: rep.id,
      text: rep.text,
      siteId: EVAL_SITE.id,
      zoneId: rep.zone,
      hazardHint: null,
      createdAt: rep.createdAt,
      device: rep.device,
      anonymous: true,
    });
    await processReport({ repo, jira, llm, now: () => NOW }, rep.id);
  }

  const rows = await Promise.all(ordered.map(async (rep) => ({ rep, rec: (await repo.getReport(rep.id))! })));
  const hazards = rows.filter((x) => x.rep.hazard);
  const nonHazards = rows.filter((x) => !x.rep.hazard);

  // Pairwise linking quality over real hazard reports.
  let tp = 0;
  let predicted = 0;
  let actual = 0;
  for (let i = 0; i < hazards.length; i++) {
    for (let j = i + 1; j < hazards.length; j++) {
      const a = hazards[i]!;
      const b = hazards[j]!;
      const same = a.rep.hazard === b.rep.hazard;
      const linked = !!a.rec.clusterId && a.rec.clusterId === b.rec.clusterId;
      if (same) actual++;
      if (linked) predicted++;
      if (same && linked) tp++;
    }
  }

  const byCluster = new Map<string, Set<string>>();
  for (const x of rows) {
    if (!x.rec.clusterId) continue;
    const set = byCluster.get(x.rec.clusterId) ?? new Set<string>();
    set.add(x.rep.hazard ?? '(not a hazard)');
    byCluster.set(x.rec.clusterId, set);
  }
  const mergeDetails = [...byCluster.values()].filter((s) => s.size > 1).map((s) => [...s].join(' + '));

  const labels = [...new Set(hazards.map((x) => x.rep.hazard!))];
  const multi = labels.filter((l) => hazards.filter((x) => x.rep.hazard === l).length > 1);
  let split = 0;
  let exact = 0;
  for (const l of multi) {
    const members = hazards.filter((x) => x.rep.hazard === l);
    const clusters = new Set(members.map((x) => x.rec.clusterId ?? `none-${x.rep.id}`));
    if (clusters.size > 1) split++;
    const only = [...clusters][0]!;
    if (clusters.size === 1 && byCluster.get(only)?.size === 1) exact++;
  }

  const fromText = hazards.filter((x) => !x.rep.zone);
  const languages: Record<string, number> = {};
  for (const x of EVAL_REPORTS) languages[x.lang] = (languages[x.lang] ?? 0) + 1;
  const pct = (n: number, d: number) => (d === 0 ? 1 : n / d);

  return {
    mode,
    reports: rows.length,
    hazards: hazards.length,
    languages,
    pairPrecision: pct(tp, predicted),
    pairRecall: pct(tp, actual),
    wrongMerges: mergeDetails.length,
    splitHazards: split,
    exactStories: exact,
    multiReportHazards: multi.length,
    nonHazardsFiltered: nonHazards.filter((x) => !x.rec.report.analysis.isHazard && !x.rec.clusterId).length,
    nonHazards: nonHazards.length,
    hazardsKept: hazards.filter((x) => x.rec.report.analysis.isHazard).length,
    categoryAccuracy: pct(hazards.filter((x) => x.rec.report.analysis.category === TRUTH[x.rep.hazard!]!.category).length, hazards.length),
    objectAccuracy: pct(hazards.filter((x) => x.rec.report.analysis.object === TRUTH[x.rep.hazard!]!.object).length, hazards.length),
    zoneFromText: fromText.filter((x) => x.rec.report.zoneId === zoneOf(x.rep)).length,
    zoneFromTextTotal: fromText.length,
    adjudications: counter.adjudications,
    aiCallsMissing: counter.missing,
    mergeDetails,
  };
}
