import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolverHandlers } from '../src/backend/resolvers';

// src/index.ts writes every resolver out one by one, so static analysis (Atlassian's FSRT) can
// trace each of them. This keeps that list complete: a new handler must also be registered.
describe('Custom UI resolver registration', () => {
  const source = readFileSync('src/index.ts', 'utf8');
  const defined = [...source.matchAll(/resolver\.define\('(\w+)', \(req\) => runResolver\('(\w+)', req\)\)/g)];

  it('registers every resolver handler exactly once', () => {
    const handlers = Object.keys(resolverHandlers({} as never, () => 'test')).sort();
    const names = defined.map((m) => m[1]);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(handlers);
  });

  it('routes each name to the handler of the same name', () => {
    for (const m of defined) expect(m[2]).toBe(m[1]);
  });
});
