import { beforeEach, describe, expect, it } from 'vitest';

// The demo tour runs in the browser; a tiny in-memory localStorage stands in for it here.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
};
const { qrStepArrived, qrStepStarted, startQrStep } = await import('../static/radar/src/tour');

describe('demo tour: the worker-page step', () => {
  beforeEach(() => store.clear());

  it('is not done just because the page was opened', () => {
    startQrStep('site-1', 8);
    expect(qrStepStarted('site-1')).toBe(8);
    expect(qrStepArrived('site-1', 8)).toBe(false);
  });

  it('is done once the site has a report it did not have when the page was opened', () => {
    startQrStep('site-1', 8);
    expect(qrStepArrived('site-1', 9)).toBe(true);
  });

  it('never counts reports on another site, or before the page was opened', () => {
    expect(qrStepArrived('site-1', 50)).toBe(false);
    startQrStep('site-1', 8);
    expect(qrStepArrived('site-2', 50)).toBe(false);
  });
});
