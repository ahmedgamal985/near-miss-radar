import { describe, expect, it } from 'vitest';
import { HUB_TITLE, createStarterProcedures } from '../src/backend/context/starterProcedures';
import type { ConfluencePort } from '../src/backend/confluenceReport';

describe('createStarterProcedures', () => {
  it('creates the hub, puts five procedures under it, then links them from the hub', async () => {
    const calls: string[] = [];
    let hubBody = '';
    const port: ConfluencePort = {
      listSpaces: async () => [],
      async createPage(spaceId, title, _html, parentId) {
        calls.push(`create ${title} in ${spaceId}${parentId ? ` under ${parentId}` : ''}`);
        return { id: title === HUB_TITLE ? '100' : String(calls.length), url: '/wiki/x' };
      },
      async updatePage(id, _title, html) {
        calls.push(`update ${id}`);
        hubBody = html;
      },
    };
    const out = await createStarterProcedures(port, '42');
    expect(out).toEqual({ pageId: '100', title: HUB_TITLE, url: '/wiki/x' });
    expect(calls[0]).toBe(`create ${HUB_TITLE} in 42`);
    expect(calls.slice(1, 6).every((c) => c.endsWith('under 100'))).toBe(true);
    expect(calls[6]).toBe('update 100');
    expect(hubBody).toContain('ri:content-title="Scaffold inspection and tagging"');
    expect(hubBody).toContain('ri:content-title="Electrical isolation (lockout/tagout)"');
  });
});
