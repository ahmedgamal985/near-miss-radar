import { describe, expect, it } from 'vitest';
import {
  buildRiskContext,
  contextText,
  fetchGraphSnapshot,
  toPath,
  type GraphResponse,
  type GraphSnapshot,
  type GraphWorkItem,
  type KnownItems,
  type TwgPort,
} from '../src/backend/context/riskContext';
import { parsePageId } from '../src/backend/context/service';
import { SITE } from './fixtures';
import { DEMO_CONTEXT_TASKS } from '../src/backend/sites';

const item = (o: Partial<GraphWorkItem> & { key: string; summary: string }): GraphWorkItem => ({
  issueId: null,
  description: '',
  type: 'Task',
  status: 'To Do',
  done: false,
  assignee: null,
  ...o,
});
const cluster = { id: 'c1', zoneId: 'gate-4', object: 'scaffold' as const, category: 'fall' as const, fixIssueKey: null };
const noKnown = (): KnownItems => ({ reportClusters: new Map(), fixTasks: new Map() });
const snap = (o: Partial<GraphSnapshot> = {}): GraphSnapshot => ({ siteSpaceKey: 'SAFE', siteItems: [], teams: [], teamSpaces: [], procedures: null, ...o });

describe('buildRiskContext', () => {
  it("gives the demo's risks real context: fixed here before at Gate 4, the person to involve, related crane work", () => {
    const judge = { accountId: 'judge-1', name: 'Judge' };
    const siteItems = DEMO_CONTEXT_TASKS.map((t, i) =>
      item({ key: `SAFE-${20 + i}`, summary: t.summary, description: t.description, done: t.done, status: t.done ? 'Done' : 'To Do', assignee: judge }),
    );
    const gate = buildRiskContext(snap({ siteItems }), SITE, cluster, new Set(), noKnown());
    expect(gate.fixedBefore?.key).toBe('SAFE-20');
    expect(gate.people[0]).toEqual({ accountId: 'judge-1', name: 'Judge', reason: 'Fixed SAFE-20 at this place before' });
    const crane = buildRiskContext(snap({ siteItems }), SITE, { ...cluster, zoneId: 'crane', object: 'crane', category: 'struck_by' }, new Set(), noKnown());
    expect(crane.related.map((r) => r.key)).toEqual(['SAFE-21']);
    expect(crane.fixedBefore).toBeNull();
  });

  it('finds related work by hazard and place, skipping its own reports and other risks', () => {
    const known = noKnown();
    known.reportClusters.set('900', 'other-risk');
    const v = buildRiskContext(
      snap({
        siteItems: [
          item({ key: 'SAFE-1', summary: 'Scaffold at gate 4 is shaking' }), // own report
          item({ key: 'SAFE-2', issueId: '900', type: 'Service request', summary: 'Scaffold at gate 4 again' }), // another risk's report
          item({ key: 'SAFE-5', type: 'Service request', summary: 'Scaffold at gate 4 wobbles' }), // an old report the app no longer tracks
          item({ key: 'SAFE-6', summary: '[Demo] Plank on the scaffold steps at gate 4 is cracked' }),
          item({ key: 'SAFE-3', summary: 'Order new scaffold planks for Gate 4', assignee: { accountId: 'u1', name: 'Omar' } }),
          item({ key: 'SAFE-4', summary: 'Canteen is crowded' }),
        ],
        teamSpaces: [
          {
            space: { ari: 'a', key: 'MAINT', name: 'Maintenance' },
            team: 'Site Facilities',
            items: [item({ key: 'MAINT-7', summary: 'Inspect scaffolding on level 3', done: true, status: 'Done' })],
          },
        ],
      }),
      SITE,
      cluster,
      new Set(['SAFE-1']),
      known,
    );
    expect(v.related.map((r) => r.key)).toEqual(['SAFE-3', 'MAINT-7']);
    expect(v.related[0]).toMatchObject({ samePlace: true, via: null, assignee: 'Omar' });
    expect(v.related[1]).toMatchObject({ samePlace: false, via: 'Site Facilities', spaceKey: 'MAINT', done: true });
    expect(v.searched).toEqual(['SAFE', 'MAINT (Site Facilities)']);
    expect(v.people[0]).toEqual({ accountId: 'u1', name: 'Omar', reason: 'Works on SAFE-3' });
    expect(v.fixedBefore).toBeNull();
  });

  it('flags a finished fix for the same hazard at the same place, and suggests who did it', () => {
    const known = noKnown();
    known.fixTasks.set('SAFE-9', { id: 'old', zoneId: 'gate-4', object: 'guardrail', category: 'fall' });
    const v = buildRiskContext(
      snap({ siteItems: [item({ key: 'SAFE-9', summary: 'Fix: Fall from height at Gate 4', done: true, status: 'Done', assignee: { accountId: 'u2', name: 'Sara' } })] }),
      SITE,
      cluster,
      new Set(),
      known,
    );
    expect(v.fixedBefore?.key).toBe('SAFE-9');
    expect(v.people[0]).toEqual({ accountId: 'u2', name: 'Sara', reason: 'Fixed SAFE-9 at this place before' });
    expect(contextText('Fall at Gate 4', v)).toContain('fixed here before (SAFE-9');
  });

  it('matches procedures by object and hazard words, with their owners', () => {
    const v = buildRiskContext(
      snap({
        procedures: [
          { title: 'Scaffold inspection checklist', url: 'https://x.atlassian.net/wiki/spaces/S/pages/1/Scaffold', owner: { accountId: 'u3', name: 'Lina' } },
          { title: 'Working at height', url: null, owner: null },
          { title: 'Hot work permit', url: null, owner: null },
        ],
      }),
      SITE,
      cluster,
      new Set(),
      noKnown(),
    );
    expect(v.procedures.map((p) => p.title)).toEqual(['Scaffold inspection checklist', 'Working at height']);
    expect(v.procedures[0]).toMatchObject({ path: '/wiki/spaces/S/pages/1/Scaffold', owner: 'Lina' });
    expect(v.people).toEqual([{ accountId: 'u3', name: 'Lina', reason: 'Owns "Scaffold inspection checklist"' }]);
    expect(v.proceduresLinked).toBe(true);
  });

  it('adds members of teams linked to the space, without duplicates, capped at six', () => {
    const members = Array.from({ length: 9 }, (_, i) => ({ accountId: `m${i}`, name: `M${i}` }));
    const v = buildRiskContext(
      snap({ teams: [{ ari: 't', name: 'Safety', url: null, members: [...members, members[0]!], jiraSpaces: [] }] }),
      SITE,
      cluster,
      new Set(),
      noKnown(),
    );
    expect(v.people).toHaveLength(6);
    expect(v.people[0]).toEqual({ accountId: 'm0', name: 'M0', reason: 'Safety team' });
  });
});

describe('toPath and parsePageId', () => {
  it('only keeps https Atlassian links, as paths', () => {
    expect(toPath('https://acme.atlassian.net/wiki/x?y=1')).toBe('/wiki/x?y=1');
    expect(toPath('https://evil.example.com/wiki/x')).toBeNull();
    expect(toPath('javascript:alert(1)')).toBeNull();
    expect(toPath(null)).toBeNull();
  });
  it('reads page ids from Confluence links', () => {
    expect(parsePageId('https://a.atlassian.net/wiki/spaces/SAFE/pages/3834034/Site+Safety+Home')).toBe('3834034');
    expect(parsePageId('https://a.atlassian.net/wiki/pages/viewpage.action?pageId=42')).toBe('42');
    expect(parsePageId(' 123 ')).toBe('123');
    expect(parsePageId('https://a.atlassian.net/browse/SAFE-1')).toBeNull();
  });
});

describe('fetchGraphSnapshot', () => {
  it('reads the site space, its teams, their Jira spaces and the procedures page', async () => {
    const calls: Array<{ op: string; vars: Record<string, unknown> }> = [];
    const responses: Record<string, GraphResponse<unknown>> = {
      nearmiss_siteContext: {
        data: {
          items: { edges: [{ node: { issueId: '1', key: 'SAFE-1', summary: 'x', status: { name: 'Done', statusCategory: { key: 'done' } }, assignee: { accountId: 'u1', name: 'Omar' } } }] },
          teams: { edges: [{ node: { id: 'team-ari', displayName: 'Site Facilities', profileUrl: 'https://a.atlassian.net/people/team/1' } }] },
          pages: { edges: [{ node: { title: 'Scaffold inspection', webUrl: 'https://a.atlassian.net/wiki/p', owner: { accountId: 'u3', name: 'Lina' } } }] },
        },
      },
      nearmiss_teamContext: {
        data: {
          m0: { edges: [{ node: { accountId: 'u4', name: 'Kareem' } }] },
          s0: {
            edges: [
              { node: { __typename: 'JiraSpace', id: 'space-ari', key: 'SAFE', name: 'Safety' } },
              { node: { __typename: 'JiraSpace', id: 'maint-ari', key: 'MAINT', name: 'Maintenance' } },
              { node: { __typename: 'ConfluenceSpace', id: 'c', key: 'SAFEDOCS', name: 'Docs' } },
            ],
          },
        },
      },
      nearmiss_teamSpaceWork: { data: { w0: { edges: [{ node: { key: 'MAINT-2', summary: 'Scaffold check' } }] } } },
    };
    const port: TwgPort = {
      async query(op, _q, vars) {
        calls.push({ op, vars });
        return responses[op] as never;
      },
      projectAri: async () => 'space-ari',
      pageAri: (id) => `page-${id}`,
    };
    const s = await fetchGraphSnapshot(port, 'SAFE', '77');
    expect(calls.map((c) => c.op)).toEqual(['nearmiss_siteContext', 'nearmiss_teamContext', 'nearmiss_teamSpaceWork']);
    expect(calls[0]!.vars).toEqual({ space: 'space-ari', page: 'page-77', withPage: true });
    expect(calls[2]!.vars).toEqual({ w0: 'maint-ari' });
    expect(s.siteItems[0]).toMatchObject({ key: 'SAFE-1', done: true, assignee: { accountId: 'u1', name: 'Omar' } });
    expect(s.teams[0]).toMatchObject({ name: 'Site Facilities', members: [{ accountId: 'u4', name: 'Kareem' }] });
    expect(s.teamSpaces).toEqual([{ space: { ari: 'maint-ari', key: 'MAINT', name: 'Maintenance' }, team: 'Site Facilities', items: [expect.objectContaining({ key: 'MAINT-2' })] }]);
    expect(s.procedures).toEqual([{ title: 'Scaffold inspection', url: 'https://a.atlassian.net/wiki/p', owner: { accountId: 'u3', name: 'Lina' } }]);
  });

  it('fails clearly when the graph returns only errors', async () => {
    const port: TwgPort = {
      query: async () => ({ errors: [{ message: 'scope missing' }] }),
      projectAri: async () => 'a',
      pageAri: (id) => id,
    };
    await expect(fetchGraphSnapshot(port, 'SAFE', null)).rejects.toThrow(/scope missing/);
  });
});
