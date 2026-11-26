import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EVAL_REPORTS } from './dataset';
import { runEval, type EvalResult } from './evaluate';

const p = (x: number) => `${(x * 100).toFixed(1)}%`;

function table(rules: EvalResult, offline: EvalResult): string {
  const row = (label: string, f: (r: EvalResult) => string) => `| ${label} | ${f(rules)} | ${f(offline)} |`;
  return [
    '| Metric | Linking rules (correct classification, cautious AI check) | Whole pipeline with the AI switched off |',
    '|---|---|---|',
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

  it('keeps linking precise and never mixes hazards when the classification is right', async () => {
    const rules = await runEval('rules');
    const offline = await runEval('offline');
    if (process.env.EVAL_PRINT) console.log(JSON.stringify({ rules, offline }, null, 1));
    // Regression guard: these are the numbers published in eval/RESULTS.md.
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

Two honest conditions, run through the same pipeline code as production:

- **Linking rules**: each report gets a correct classification (the AI's job), and the borderline "same hazard?" AI check
  always answers "separate", its most cautious answer. This isolates the rules that decide which reports belong together.
- **AI switched off**: the whole pipeline with no AI at all, so the multilingual keyword fallback classifies every report.
  This is the worst case (AI down or over its daily budget).

${table(rules, offline)}
${offline.mergeDetails.length ? `\nWith the AI switched off, the mixed stories were: ${offline.mergeDetails.map((d) => `*${d}*`).join('; ')}.\n` : ''}
**How to read it.**

- With a correct classification, the rules reproduced every hazard exactly and never mixed two hazards. ${rules.adjudications} borderline pairs
  (related equipment in the same place, such as the Gate 4 scaffold and the ladder next to it) went to the AI check instead of being
  linked automatically, and its cautious "separate" answer kept them apart.
- With no AI at all, linking stays precise (${p(offline.pairPrecision)}) because two reports must share a place *and* name the same
  equipment before they are linked; recall drops because the keywords miss some phrasings, so those reports wait as separate risks.
- Offline, nothing is thrown away: a message the keywords can't classify is kept as a low-level risk for a person to review,
  because dropping a real hazard is worse than showing a canteen complaint. With a correct classification, all non-hazards were kept out.

Run it: \`EVAL_WRITE=1 npx vitest run eval\` (the numbers are also checked on every test run).
`,
      );
    }
  });
});
