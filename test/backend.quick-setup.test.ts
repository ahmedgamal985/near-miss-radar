import { describe, expect, it } from 'vitest';
import { MemoryRepo } from '../src/backend/db/memoryRepo';
import { JiraError } from '../src/backend/jira/forgeJira';
import type { Permission } from '../src/backend/platform';
import { KeyTakenError, NameTakenError, QuickSetupError, SPACE_DESCRIPTION, quickSetup, type QuickSetupPort } from '../src/backend/quickSetup';
import { guard, resolverHandlers, type ResolverDeps } from '../src/backend/resolvers';

const noWait = async () => {};

/** An in-memory Jira that records what quick setup creates. */
function fakeJira(opts: { resolutions?: string[]; takenKeys?: string[]; hiddenKeys?: string[]; takenNames?: string[]; deskDelay?: number; withTask?: boolean; requestTypes?: Array<{ id: string; name: string; issueTypeId: string }>; requestTypeFails?: boolean; desks?: Array<{ id: string; projectKey: string; projectName: string; description: string }> } = {}) {
  const calls: string[] = [];
  const resolutions = [...(opts.resolutions ?? [])];
  let deskPolls = 0;
  let project: { id: string; key: string } | null = null;
  const types = opts.withTask === false ? [{ id: '2', name: 'Service request', subtask: false }] : [{ id: '1', name: 'Task', subtask: false }, { id: '2', name: 'Service request', subtask: false }];
  const requestTypes = [...(opts.requestTypes ?? [{ id: '50', name: 'Get help', issueTypeId: '2' }])];
  const port: QuickSetupPort = {
    myAccountId: async () => 'acc-admin',
    listResolutions: async () => resolutions,
    createResolution: async (name) => {
      calls.push(`resolution:${name}`);
      resolutions.push(name);
    },
    projectExists: async (key) => (opts.takenKeys ?? []).includes(key),
    listServiceDesks: async () => (opts.desks ?? []).map(({ id, projectKey, projectName }) => ({ id, projectKey, projectName })),
    projectInfo: async (key) => {
      const d = (opts.desks ?? []).find((x) => x.projectKey === key);
      if (!d) throw new Error('not found');
      return { id: `p-${key}`, description: d.description };
    },
    createServiceProject: async ({ key, name, leadAccountId }) => {
      if ((opts.hiddenKeys ?? []).includes(key)) throw new KeyTakenError('Key in use');
      if ((opts.takenNames ?? []).includes(name)) throw new NameTakenError('Name in use');
      calls.push(`project:${key}:${name}:${leadAccountId}`);
      project = { id: '900', key };
      return project;
    },
    findServiceDesk: async (key) => {
      const existing = (opts.desks ?? []).find((x) => x.projectKey === key);
      if (existing) return { id: existing.id };
      deskPolls++;
      return project?.key === key && deskPolls > (opts.deskDelay ?? 0) ? { id: '77' } : null;
    },
    projectIssueTypes: async () => types,
    addIssueTypeToProject: async (projectId, name) => {
      calls.push(`issuetype:${projectId}:${name}`);
    },
    listRequestTypes: async () => requestTypes,
    createRequestType: async (deskId, input) => {
      if (opts.requestTypeFails) throw new Error('nope');
      calls.push(`requesttype:${deskId}:${input.name}:${input.issueTypeId}`);
      return { id: '61' };
    },
  };
  return { port, calls };
}

describe('quick setup', () => {
  it('creates the resolution, the space and the request type on a brand-new site', async () => {
    const { port, calls } = fakeJira();
    const r = await quickSetup(port, { wait: noWait });
    expect(r).toEqual({
      projectKey: 'SAFE',
      serviceDeskId: '77',
      requestTypeId: '61',
      created: ['the "Done" resolution', 'the service space SAFE', 'the "Report a hazard" request type'],
    });
    expect(calls).toEqual(['resolution:Done', 'project:SAFE:Site Safety:acc-admin', 'requesttype:77:Report a hazard:2']);
  });

  it('keeps an existing Done resolution and reuses its own request type', async () => {
    const { port, calls } = fakeJira({ resolutions: ['done '], requestTypes: [{ id: '55', name: 'Report a Hazard', issueTypeId: '2' }] });
    const r = await quickSetup(port, { wait: noWait });
    expect(r.requestTypeId).toBe('55');
    expect(calls.some((c) => c.startsWith('resolution'))).toBe(false);
    expect(calls.some((c) => c.startsWith('requesttype'))).toBe(false);
  });

  it('skips keys and names that are taken, including keys the admin cannot see', async () => {
    const { port, calls } = fakeJira({ takenKeys: ['SAFE'], hiddenKeys: ['SAFETY'], takenNames: ['Site Safety'] });
    const r = await quickSetup(port, { wait: noWait });
    expect(r.projectKey).toBe('NMR');
    expect(calls).toContain('project:NMR:Site Safety 2:acc-admin');
  });

  it('waits for the service desk to appear after the project is created', async () => {
    const { port } = fakeJira({ deskDelay: 3 });
    expect((await quickSetup(port, { wait: noWait })).serviceDeskId).toBe('77');
  });

  it('gives a clear message when the service desk never appears', async () => {
    const { port } = fakeJira({ deskDelay: 99 });
    await expect(quickSetup(port, { wait: noWait })).rejects.toThrow(/created but isn't ready yet/);
  });

  it('adds the Task work type when the template has none', async () => {
    const { port, calls } = fakeJira({ withTask: false });
    const r = await quickSetup(port, { wait: noWait });
    expect(calls).toContain('issuetype:900:Task');
    expect(r.created).toContain('the Task work type');
  });

  it('never reuses a template request type, which may have extra required fields', async () => {
    const { port, calls } = fakeJira({ requestTypes: [{ id: '50', name: 'Ask a safety question', issueTypeId: '2' }] });
    expect((await quickSetup(port, { wait: noWait })).requestTypeId).toBe('61');
    expect(calls).toContain('requesttype:77:Report a hazard:2');
  });

  it('says what to do if the request type cannot be added', async () => {
    const { port } = fakeJira({ requestTypeFails: true });
    await expect(quickSetup(port, { wait: noWait })).rejects.toThrow(/Choose SAFE and a request type below/);
  });

  it('reuses a space an earlier run created, and ignores look-alikes', async () => {
    const { port, calls } = fakeJira({
      desks: [
        { id: '70', projectKey: 'SAFE', projectName: 'Site Safety', description: 'Our own safety desk' },
        { id: '71', projectKey: 'SAFETY', projectName: 'Site Safety 2', description: SPACE_DESCRIPTION },
      ],
    });
    const r = await quickSetup(port, { wait: noWait });
    expect(r.projectKey).toBe('SAFETY');
    expect(r.serviceDeskId).toBe('71');
    expect(calls.some((c) => c.startsWith('project:'))).toBe(false);
    expect(r.created).not.toContain('the service space SAFETY');
  });

  it('stops when every suggested key is taken', async () => {
    const { port } = fakeJira({ takenKeys: ['SAFE', 'SAFETY', 'NMR', 'NEARMISS', 'NMR2', 'NMR3', 'NMR4', 'NMR5', 'NMR6', 'NMR7'] });
    await expect(quickSetup(port, { wait: noWait })).rejects.toBeInstanceOf(QuickSetupError);
  });
});

describe('quickSetup resolver', () => {
  function run(granted: Permission[], port?: QuickSetupPort) {
    const deps: ResolverDeps = {
      repo: new MemoryRepo(),
      jira: {} as never,
      now: () => new Date('2026-11-25T10:00:00Z'),
      userHas: async (perms) => Object.fromEntries(perms.map((p) => [p, granted.includes(p)])) as Record<Permission, boolean>,
      intakeBaseUrl: async () => 'https://example.test',
      enqueueReport: async () => {},
      log: () => {},
      ...(port ? { quickSetup: async () => port } : {}),
    };
    return guard(deps, 'quickSetup', () => resolverHandlers(deps, () => 'acc-admin').quickSetup());
  }

  it('is for Jira admins only', async () => {
    const res = await run(['BROWSE_PROJECTS'], fakeJira().port);
    expect(res).toEqual({ ok: false, error: 'Only Jira admins can change site settings.' });
  });

  it('returns what it created', async () => {
    const res = await run(['ADMINISTER'], fakeJira().port);
    expect(res.ok && res.data.projectKey).toBe('SAFE');
  });

  it('turns Jira errors into a message an admin can act on', async () => {
    const { port } = fakeJira();
    port.createResolution = async () => {
      throw new JiraError('Create the Done resolution: only Jira admins can do this.', 403);
    };
    const res = await run(['ADMINISTER'], port);
    expect(res).toEqual({ ok: false, error: 'Only Jira admins can set this up. Ask an admin, or choose an existing service space below.' });
  });
});

describe('letting the app file QR reports', () => {
  it('adds the app as a customer of the space it set up', async () => {
    const { port, calls } = fakeJira();
    port.allowAppToFileRequests = async (deskId) => void calls.push(`customer:${deskId}`);
    const out = await quickSetup(port, { wait: noWait });
    expect(calls.at(-1)).toBe(`customer:${out.serviceDeskId}`);
  });

  it('explains clearly when the app cannot be added', async () => {
    const { port } = fakeJira();
    port.allowAppToFileRequests = async () => {
      throw new Error('403');
    };
    await expect(quickSetup(port, { wait: noWait })).rejects.toThrow(/couldn't be added as a customer/);
  });

  it('lets Forge ask the admin to allow access instead of hiding it', async () => {
    const { port } = fakeJira();
    const consent = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    port.allowAppToFileRequests = async () => {
      throw consent;
    };
    await expect(quickSetup(port, { wait: noWait })).rejects.toBe(consent);
    // guard() must rethrow it too, so the platform can show its "Allow access" screen.
    await expect(guard({ log: () => {} }, 'x', async () => { throw consent; })).rejects.toBe(consent);
    await expect(guard({ log: () => {} }, 'x', async () => { throw new Error('boom'); })).resolves.toEqual({ ok: false, error: 'Something went wrong. Try again in a moment.' });
  });
});
