import { describe, expect, it } from 'vitest';
import { ForgeJira, type ForgeApi } from '../src/backend/jira/forgeJira';

function fakeApi(responses: Response[]): ForgeApi & { bodies: unknown[] } {
  const bodies: unknown[] = [];
  return {
    bodies,
    route: (s, ...v) => s.reduce((acc, part, i) => acc + part + (i < v.length ? String(v[i]) : ''), ''),
    requestJira: async (_path, init) => {
      bodies.push(JSON.parse(String(init?.body ?? 'null')));
      return responses.shift()!;
    },
  };
}
const created = () => new Response(JSON.stringify({ issueId: 7, issueKey: 'SAFE-7' }), { status: 201 });

describe('ForgeJira.createRequest', () => {
  it('files with the summary alone when the request type has no description field', async () => {
    const api = fakeApi([
      new Response(JSON.stringify({ errorMessage: "The field 'description' is not valid for this request type" }), { status: 400 }),
      created(),
    ]);
    const out = await new ForgeJira(api).createRequest({ serviceDeskId: '1', requestTypeId: '2', summary: 'S', description: 'D' });
    expect(out).toEqual({ id: '7', key: 'SAFE-7' });
    expect((api.bodies[1] as { requestFieldValues: object }).requestFieldValues).toEqual({ summary: 'S' });
  });

  it('does not retry other validation errors', async () => {
    const api = fakeApi([new Response(JSON.stringify({ errorMessage: 'Request type not found' }), { status: 400 })]);
    await expect(new ForgeJira(api).createRequest({ serviceDeskId: '1', requestTypeId: '2', summary: 'S', description: 'D' })).rejects.toThrow('Request type not found');
    expect(api.bodies).toHaveLength(1);
  });
});

describe('ForgeJira.createIssue', () => {
  it('creates the task unassigned when Jira refuses the suggested assignee', async () => {
    const api = fakeApi([
      new Response(JSON.stringify({ errors: { assignee: 'User cannot be assigned' } }), { status: 400 }),
      new Response(JSON.stringify({ id: 8, key: 'SAFE-8' }), { status: 201 }),
    ]);
    const out = await new ForgeJira(api).createIssue({ projectKey: 'SAFE', issueTypeName: 'Task', summary: 'Fix', descriptionText: 'D', assigneeAccountId: 'u1' });
    expect(out).toEqual({ id: '8', key: 'SAFE-8' });
    const fields = (b: unknown) => (b as { fields: Record<string, unknown> }).fields;
    expect(fields(api.bodies[0]).assignee).toEqual({ accountId: 'u1' });
    expect(fields(api.bodies[1]).assignee).toBeUndefined();
  });
});
