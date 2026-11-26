import type { ChatResponse, Prompt } from '@forge/llm';

export type LlmPrompt = Prompt;
export type LlmResponse = ChatResponse;

/** The only thing the app needs from an LLM. Lets tests run without Forge. */
export interface LlmPort {
  chat(prompt: LlmPrompt): Promise<LlmResponse>;
}

/**
 * Forge LLM model ids, preferred first. Model availability changes over time
 * (Forge gives notice before retiring a model), so every task has fallbacks:
 * if Forge says a model isn't supported, we move to the next one instead of
 * dropping to the offline analysis.
 * Source: developer.atlassian.com/platform/forge/runtime-reference/forge-llms-models/
 */
export const MODEL_CHAINS: Record<string, readonly string[]> = {
  // Fast and cheap for the per-report analysis.
  'claude-haiku-4-5-20251001': ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-sonnet-5'],
  // Stronger reasoning for the borderline "same hazard?" decision.
  'claude-sonnet-4-6': ['claude-sonnet-4-6', 'claude-sonnet-5', 'claude-opus-4-6'],
};

/** Models that reject temperature/top_p (per the Forge LLM API reference). */
export const NO_SAMPLING_PARAMS = new Set(['claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5']);

const MODEL_UNAVAILABLE = /not supported|deprecated|unknown model|model .*not (found|available)/i;

/** Wrap a raw chat function with the model fallback chain. Exported for tests. */
export function withModelFallback(chat: (p: LlmPrompt) => Promise<LlmResponse>): LlmPort {
  return {
    async chat(prompt) {
      const chain = MODEL_CHAINS[prompt.model] ?? [prompt.model];
      let lastError: unknown;
      for (const model of chain) {
        const attempt: LlmPrompt = { ...prompt, model };
        if (NO_SAMPLING_PARAMS.has(model)) {
          delete attempt.temperature;
          delete attempt.top_p;
        }
        try {
          return await chat(attempt);
        } catch (err) {
          lastError = err;
          const message = err instanceof Error ? err.message : String(err);
          if (!MODEL_UNAVAILABLE.test(message)) throw err; // a real failure: let the caller retry or fall back
        }
      }
      throw lastError instanceof Error ? lastError : new Error('No supported model available.');
    },
  };
}

/** Production adapter: Forge LLMs (data stays on Atlassian). */
export const forgeLlm: LlmPort = withModelFallback(async (prompt) => {
  const { chat } = await import('@forge/llm');
  return chat(prompt);
});
