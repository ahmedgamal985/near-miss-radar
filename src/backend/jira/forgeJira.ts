import type { IntakeJiraPort } from '../intake/handler';
import { adfToText, textToAdf } from './adf';
import { INTAKE_PROPERTY_KEY, type CreateIssueInput, type IntakeProperty, type IssueSnapshot, type JiraPort } from './port';

/** The pieces of @forge/api we use, injectable for tests. */
export interface ForgeApi {
  requestJira(path: RouteLike, init?: RequestInit): Promise<Response>;
  route(strings: TemplateStringsArray, ...values: Array<string | number>): RouteLike;
}
// The Route type is opaque; we only pass it back to requestJira.
export type RouteLike = { readonly value: string } | unknown;

export class JiraError extends Error {
  override name = 'JiraError';
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function check(res: Response, what: string): Promise<Response> {
  if (res.ok) return res;
  let detail = '';
  try {
    const body = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string>; errorMessage?: string };
    detail = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {}), body.errorMessage ?? ''].filter(Boolean).join('; ');
  } catch {
    /* body was not JSON */
  }
  throw new JiraError(`${what} failed (${res.status})${detail ? `: ${detail}` : ''}`, res.status);
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

interface IssueResponse {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    created?: string;
    reporter?: { accountId?: string } | null;
    issuetype?: { name?: string };
    project?: { key?: string };
    attachment?: unknown[];
    status?: { statusCategory?: { key?: string } };
  };
  properties?: Record<string, unknown>;
}

function toSnapshot(r: IssueResponse): IssueSnapshot {
  const cat = r.fields.status?.statusCategory?.key;
  return {
    id: String(r.id),
    key: r.key,
    projectKey: r.fields.project?.key ?? '',
    issueTypeName: r.fields.issuetype?.name ?? '',
    labels: r.fields.labels ?? [],
    summary: r.fields.summary ?? '',
    descriptionText: adfToText(r.fields.description),
    reporterAccountId: r.fields.reporter?.accountId ?? null,
    created: r.fields.created ?? new Date().toISOString(),
    attachmentCount: r.fields.attachment?.length ?? 0,
    statusCategory: cat === 'done' ? 'done' : cat === 'indeterminate' ? 'indeterminate' : 'new',
    intake: (r.properties?.[INTAKE_PROPERTY_KEY] as IntakeProperty | undefined) ?? null,
  };
}

/** Jira adapter that acts as the app (asApp). */
export class ForgeJira implements JiraPort, IntakeJiraPort {
  constructor(private readonly api: ForgeApi) {}

  private r(strings: TemplateStringsArray, ...values: Array<string | number>) {
    return this.api.route(strings, ...values);
  }

  async getIssue(idOrKey: string): Promise<IssueSnapshot | null> {
    const res = await this.api.requestJira(
      this.r`/rest/api/3/issue/${idOrKey}?fields=summary,description,labels,created,reporter,issuetype,project,attachment,status&properties=${INTAKE_PROPERTY_KEY}`,
      { headers: { Accept: 'application/json' } },
    );
    if (res.status === 404) return null;
    return toSnapshot((await (await check(res, 'Read issue')).json()) as IssueResponse);
  }

  async createIssue(input: CreateIssueInput): Promise<{ id: string; key: string }> {
    const post = (assignee?: string) =>
      this.api.requestJira(this.r`/rest/api/3/issue`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          fields: {
            project: { key: input.projectKey },
            issuetype: { name: input.issueTypeName },
            summary: input.summary,
            description: textToAdf(input.descriptionText),
            labels: input.labels ?? [],
            ...(assignee ? { assignee: { accountId: assignee } } : {}),
          },
          properties: Object.entries(input.properties ?? {}).map(([key, value]) => ({ key, value })),
        }),
      });
    let res = await post(input.assigneeAccountId);
    // The suggested person may not be assignable in this space: never lose the task over it.
    if (res.status === 400 && input.assigneeAccountId) res = await post();
    const created = (await (await check(res, 'Create issue')).json()) as { id: string; key: string };
    for (const other of input.relatesTo ?? []) {
      const link = await this.api.requestJira(this.r`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key: created.key }, outwardIssue: { key: other } }),
      });
      // A missing link type must not lose the task: links are a convenience.
      if (!link.ok) break;
    }
    return { id: String(created.id), key: created.key };
  }

  /** Move an issue to a done status (used for the demo's past fix work). */
  async markDone(issueKey: string): Promise<void> {
    const list = await check(await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}/transitions`, { headers: JSON_HEADERS }), 'Read transitions');
    const { transitions } = (await list.json()) as { transitions: Array<{ id: string; to?: { statusCategory?: { key?: string } } }> };
    const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
    if (!done) throw new JiraError(`No transition to a done status for ${issueKey}`, 409);
    const post = (fields?: Record<string, unknown>) =>
      this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}/transitions`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ transition: { id: done.id }, ...(fields ? { fields } : {}) }),
      });
    let res = await post({ resolution: { name: 'Done' } });
    // Workflows without a resolution screen reject the field: close without it.
    if (res.status === 400) res = await post();
    await check(res, 'Close task');
  }

  /** Summaries of issues in a project that carry every one of the labels (at most 50). */
  async summariesWithLabels(projectKey: string, labels: string[]): Promise<string[]> {
    const quote = (s: string) => `"${s.replace(/["\\]/g, '')}"`;
    const jql = [`project = ${quote(projectKey)}`, ...labels.map((l) => `labels = ${quote(l)}`)].join(' AND ');
    const res = await this.api.requestJira(this.r`/rest/api/3/search/jql?jql=${jql}&fields=summary&maxResults=50`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await (await check(res, 'Search issues')).json()) as { issues?: Array<{ fields?: { summary?: string } }> };
    return (body.issues ?? []).map((i) => i.fields?.summary ?? '').filter(Boolean);
  }

  async addInternalComment(issueKey: string, text: string): Promise<void> {
    // The sd.public.comment property makes this an internal note in JSM; elsewhere it's a normal comment.
    const res = await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: textToAdf(text), properties: [{ key: 'sd.public.comment', value: { internal: true } }] }),
    });
    await check(res, 'Add internal note');
  }

  async addPublicReply(issueKey: string, text: string): Promise<void> {
    const res = await this.api.requestJira(this.r`/rest/servicedeskapi/request/${issueKey}/comment`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: text, public: true }),
    });
    await check(res, 'Reply to customer');
  }

  async addLabels(issueKey: string, labels: string[]): Promise<void> {
    const res = await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } }),
    });
    await check(res, 'Add labels');
  }

  async createRequest(input: { serviceDeskId: string; requestTypeId: string; summary: string; description: string }) {
    const post = (fields: Record<string, string>) =>
      this.api.requestJira(this.r`/rest/servicedeskapi/request`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ serviceDeskId: input.serviceDeskId, requestTypeId: input.requestTypeId, requestFieldValues: fields }),
      });
    let res = await post({ summary: input.summary, description: input.description });
    // Some request types have no description field. The full text is written to
    // the issue right after creation, so filing with the summary alone is fine.
    if (res.status === 400) {
      const text = await res.text();
      if (!/description/i.test(text)) throw new JiraError(`Create request failed (400): ${text.slice(0, 300)}`, 400);
      res = await post({ summary: input.summary });
    }
    const body = (await (await check(res, 'Create request')).json()) as { issueId: string; issueKey: string };
    return { id: String(body.issueId), key: body.issueKey };
  }

  async setIntakeProperty(issueKey: string, value: IntakeProperty): Promise<void> {
    const res = await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}/properties/${INTAKE_PROPERTY_KEY}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(value),
    });
    await check(res, 'Save report details');
  }

  async setDescription(issueKey: string, text: string): Promise<void> {
    const res = await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ fields: { description: textToAdf(text) } }),
    });
    await check(res, 'Save description');
  }

  async attachFile(issueKey: string, file: { bytes: Buffer; contentType: string; filename: string }): Promise<void> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.contentType }), file.filename);
    const res = await this.api.requestJira(this.r`/rest/api/3/issue/${issueKey}/attachments`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: form,
    });
    await check(res, 'Attach photo');
  }

  /** Service desks the app can see, for the setup screen. */
  async listServiceDesks(): Promise<Array<{ id: string; projectKey: string; projectName: string }>> {
    const res = await this.api.requestJira(this.r`/rest/servicedeskapi/servicedesk?limit=100`, { headers: { Accept: 'application/json' } });
    const body = (await (await check(res, 'List service projects')).json()) as {
      values: Array<{ id: string; projectKey: string; projectName: string }>;
    };
    return body.values.map((v) => ({ id: String(v.id), projectKey: v.projectKey, projectName: v.projectName }));
  }

  async listRequestTypes(serviceDeskId: string): Promise<Array<{ id: string; name: string }>> {
    const res = await this.api.requestJira(this.r`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await (await check(res, 'List request types')).json()) as { values: Array<{ id: string; name: string }> };
    return body.values.map((v) => ({ id: String(v.id), name: v.name }));
  }

  /** Required fields of a request type beyond summary and description. */
  async requestTypeExtraRequiredFields(serviceDeskId: string, requestTypeId: string): Promise<string[]> {
    const res = await this.api.requestJira(this.r`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await (await check(res, 'Read request type fields')).json()) as {
      requestTypeFields?: Array<{ fieldId: string; name: string; required?: boolean }>;
    };
    return (body.requestTypeFields ?? []).filter((f) => f.required && f.fieldId !== 'summary' && f.fieldId !== 'description').map((f) => f.name);
  }

  /** Resolution names on the site (a site with no "Done" can't close anything). */
  async listResolutions(): Promise<string[]> {
    const res = await this.api.requestJira(this.r`/rest/api/3/resolution`, { headers: { Accept: 'application/json' } });
    const body = (await (await check(res, 'List resolutions')).json()) as Array<{ name: string }>;
    return body.map((r) => r.name);
  }

  /** Issue type names available in a project (to confirm fix tasks can be created). */
  async projectIssueTypes(projectKey: string): Promise<string[]> {
    const res = await this.api.requestJira(this.r`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } });
    const body = (await (await check(res, 'Read project')).json()) as { issueTypes?: Array<{ name: string }> };
    return (body.issueTypes ?? []).map((t) => t.name);
  }
}

/** Production wiring: @forge/api as the app. */
export async function forgeJira(): Promise<ForgeJira> {
  const { asApp, route } = await import('@forge/api');
  return new ForgeJira({
    requestJira: (path, init) => asApp().requestJira(path as Parameters<ReturnType<typeof asApp>['requestJira']>[0], init as never) as unknown as Promise<Response>,
    route: (strings, ...values) => route(strings, ...values),
  });
}
