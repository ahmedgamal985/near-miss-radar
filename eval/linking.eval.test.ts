import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EVAL_REPORTS } from './dataset';
import { loadCassette, runEval, type EvalResult } from './evaluate';

const p = (x: number) => `${(x * 100).toFixed(1)}%`;

function table(cols: Array<[string, EvalResult]>): string {
  const row = (label: string, f: (r: EvalResult) => string) => `| ${label} | ${cols.map(([, r]) => f(r)).join(' | ')} |`;
  return [
    `| Metric | ${cols.map(([h]) => h).join(' | ')} |`,
    `|---|${cols.map(() => '---').join('|')}|`,
    row('Linking precision (pairs of reports put together that really are the same hazard)', (r) => p(r.pairPrecision)),
    row('Linking recall (pairs of reports of the same hazard that were put together)', (r) => p(r.pairRecall)),
    row('Risk stories mixing two different hazards', (r) => String(r.wrongMerges)),
    row('Multi-report hazards reproduced exactly as one risk story', (r) => `${r.exactStories} of ${r.multiReportHazards}`),
    row('Multi-report hazards split over several stories', (r) => String(r.splitHazards)),
    row('Non-hazards kept out of risk stories', (r) => `${r.nonHazardsFiltered} of ${r.nonHazards}`),
    row('Hazards kept (not dropped as non-hazards)', (r) => `${r.hazardsKept} of ${r.hazards}`),
    row('Hazard category correct', (r) => p(r.categoryAccuracy)),
    row('Equipment / place object correct', (r) => p(r.objectAccuracy)),
    row('Place read from the text (general poster)', (r) => `${r.zoneFromText} of ${r.zoneFromTextTotal}`),
    row('Borderline pairs sent to the AI check', (r) => String(r.adjudications)),
  ].join('\n');
}

describe('linking accuracy on the labelled evaluation set', () => {
  it('has 100 reports in five languages', () => {
    expect(EVAL_REPORTS).toHaveLength(100);
    expect(new Set(EVAL_REPORTS.map((r) => r.lang)).size).toBe(5);
  });

  it('keeps linking precise and never mixes hazards, with the real AI, with correct classification and with no AI', async () => {
    const ai = await runEval('ai');
    const rules = await runEval('rules');
    const offline = await runEval('offline');
    // Regression guard: these are the numbers published in eval/RESULTS.md.
    expect(ai.aiCallsMissing).toBe(0); // every model call replays a recorded real answer
    expect(ai.pairPrecision).toBe(1);
    expect(ai.wrongMerges).toBe(0);
    expect(ai.pairRecall).toBeGreaterThanOrEqual(0.95);
    expect(ai.nonHazardsFiltered).toBe(ai.nonHazards);
    expect(rules.wrongMerges).toBe(0);
    expect(rules.pairPrecision).toBe(1);
    expect(rules.pairRecall).toBe(1);
    expect(offline.pairPrecision).toBeGreaterThanOrEqual(0.9);
    expect(offline.wrongMerges).toBeLessThanOrEqual(1);

    if (process.env.EVAL_WRITE) {
      const langs = Object.entries(rules.languages)
        .map(([l, n]) => `${l} ${n}`)
        .join(', ');
      writeFileSync(
        new URL('./RESULTS.md', import.meta.url),
        `# Linking accuracy

Near-Miss Radar's main promise is that it puts separate reports of the same hazard into one risk story,
across workers, shifts and languages, **without mixing up different hazards**. This is measured on a labelled set of
${rules.reports} reports from one construction site over 12 days (${rules.hazards} hazards, ${rules.nonHazards} non-hazards; ${langs}),
written the way workers write: short, informal, often without naming the place because the QR poster already says where they are.

The set deliberately includes the hard cases: different hazards in the same place (a shaking scaffold, reversing trucks and a loose ladder at Gate 4),
the same equipment in different places (scaffolds at Gate 4 and on Floor 3, forklifts in the warehouse and at the loading bay),
slip and fall hazards side by side, repeat reports from the same phone, and messages that aren't hazards at all.
The data is in [dataset.ts](dataset.ts) and the method in [evaluate.ts](evaluate.ts).

Three conditions, all run through the same pipeline code as production:

- **Real AI (production)**: the whole pipeline with the production model (Forge LLM, Claude) translating, classifying and making
  the borderline "same hazard?" calls. Its ${Object.keys(loadCassette()).length} answers were recorded once and are replayed from
  [llm-cassette.json](llm-cassette.json) on every test run, so anyone can reproduce these numbers without calling the model.
- **Linking rules**: each report gets a correct classification, and the borderline AI check always answers "separate",
  its most cautious answer. This isolates the rules that decide which reports belong together.
- **AI switched off**: no AI at all, so the multilingual keyword fallback classifies every report.
  This is the worst case (AI down or over its daily budget).

${table([
  ['Real AI (production)', ai],
  ['Linking rules (correct classification, cautious AI check)', rules],
  ['AI switched off', offline],
])}
${offline.mergeDetails.length ? `\nWith the AI switched off, the mixed stories were: ${offline.mergeDetails.map((d) => `*${d}*`).join('; ')}.\n` : ''}
**How to read it.**

- **With the real AI, no two different hazards were ever put in one risk story** (${p(ai.pairPrecision)} precision), every non-hazard
  was kept out, and ${p(ai.pairRecall)} of same-hazard pairs were linked. The AI check answered ${ai.adjudications} borderline questions, mostly
  correctly refusing to merge different hazards in the same place (the Gate 4 scaffold and the ladder next to it, oil by the stairs and
  an open hole on the same floor).
- **What the evaluation found and fixed.** The first runs exposed three real problems, now fixed and guarded by this test:
  related equipment in the same place was linked automatically (5 mixed stories); the AI check was asked about the most dangerous
  nearby risks instead of the closest matches; and every "same hazard" answer was discarded because the model's explanation was
  longer than the code accepted. Recall with the real AI went from 81% to ${p(ai.pairRecall)} with precision unchanged at 100%.
- With no AI at all, linking stays precise (${p(offline.pairPrecision)}) because two reports must share a place *and* name the same
  equipment; recall drops because keywords miss some phrasings. Nothing is thrown away offline: unclassified messages wait as
  low-level risks for a person to review, because dropping a real hazard is worse than showing a canteen complaint.

Run it: \`EVAL_WRITE=1 npx vitest run eval\` (the numbers are also checked on every test run).
`,
      );
    }
  }, 120_000);
});
