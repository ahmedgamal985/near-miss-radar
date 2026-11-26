import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { loadCassette, runEval, usedKeys } from './evaluate';

// Records the real Forge LLM's answers for the evaluation set (needs the temporary dev proxy).
// Normal test runs skip this and replay eval/llm-cassette.json instead.
describe.skipIf(!process.env.EVAL_PROXY_URL)('record the real AI answers', () => {
  it('runs the evaluation set through the production model', async () => {
    const ai = await runEval('ai');
    console.log(JSON.stringify({ precision: ai.pairPrecision, recall: ai.pairRecall, merges: ai.mergeDetails, category: ai.categoryAccuracy, object: ai.objectAccuracy, nonHazards: `${ai.nonHazardsFiltered}/${ai.nonHazards}`, adjudications: ai.adjudications, missing: ai.aiCallsMissing }));
    expect(ai.aiCallsMissing).toBe(0);
    // Keep only the answers this run used, so the recording matches the current prompts exactly.
    const all = loadCassette();
    const kept = Object.fromEntries(Object.entries(all).filter(([k]) => usedKeys.has(k)));
    writeFileSync(new URL('./llm-cassette.json', import.meta.url), JSON.stringify(kept, null, 1));
    console.log(`kept ${Object.keys(kept).length} of ${Object.keys(all).length} recorded answers`);
  }, 60 * 60 * 1000);
});
