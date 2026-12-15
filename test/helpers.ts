import type { LlmPort, LlmResponse } from '../src/backend/ai/llm';
import type { CreateIssueInput, IssueSnapshot, JiraPort } from '../src/backend/jira/port';
import type { HazardAnalysis } from '../src/core/types';
import { analysis } from './fixtures';

export const toolResponse = (name: string, args: unknown): LlmResponse => ({
  choices: [
    {
      finish_reason: 'tool_calls',
      message: { role: 'assistant', content: '', tool_calls: [{ id: '1', type: 'function', index: 0, function: { name, arguments: args as object } }] },
    },
  ],
});

/**
 * Fake LLM: analysis answers come from `byText` (first key contained in the
 * report text wins); adjudication answers from `sameHazard`.
 */
export function scriptedLlm(byText: Record<string, Partial<HazardAnalysis>>, sameHazard = false): LlmPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async chat(prompt) {
      const tool = (prompt.tool_choice as { function: { name: string } }).function.name;
      calls.push(tool);
      if (tool === 'record_verdict') return toolResponse(tool, { sameHazard, reason: 'scripted' });
      const user = String(prompt.messages[1]!.content);
      const key = Object.keys(byText).find((k) => user.includes(k));
      return toolResponse(tool, analysis(key ? byText[key] : {}));
    },
  };
}

/**
 * File a QR report exactly like the intake does: a Jira issue plus the
 * pending database record the pipeline trusts.
 */
export async function fileQrReport(
  repo: import('../src/backend/db/repo').Repo,
  jira: FakeJira,
  o: {
    id: string;
    text: string;
    siteId?: string;
    zoneId?: string | null;
    hazardHint?: import('../src/core/types').HazardCategory | null;
    createdAt?: string;
    device?: string;
    anonymous?: boolean;
    hasPhoto?: boolean;
    trackingCode?: string;
    projectKey?: string;
  },
): Promise<void> {
  const created = o.createdAt ?? '2026-11-10T05:00:00.000Z';
  jira.add({ id: o.id, created, projectKey: o.projectKey ?? 'SAFE', reporterAccountId: 'app', summary: o.text.slice(0, 60) });
  await repo.saveReport({
    report: {
      id: o.id,
      siteId: o.siteId ?? 'marina',
      zoneId: o.zoneId === undefined ? 'gate-4' : o.zoneId,
      createdAt: created,
      reporterRef: `qr:${o.device ?? `device-${o.id}`}`,
      anonymous: o.anonymous ?? true,
      hasPhoto: o.hasPhoto ?? false,
      analysis: analysis({ isHazard: true, summary: 'pending', confidence: 0.3 }),
    },
    issueKey: `SAFE-${o.id}`,
    channel: 'qr',
    trackingCode: o.trackingCode ?? null,
    originalText: o.text,
    hazardHint: o.hazardHint === undefined ? 'fall' : o.hazardHint,
    analysisSource: null,
    status: 'pending',
    clusterId: null,
  });
}

export class FakeJira implements JiraPort {
  issues = new Map<string, IssueSnapshot>();
  internal: Array<{ key: string; text: string }> = [];
  publicReplies: Array<{ key: string; text: string }> = [];
  created: CreateIssueInput[] = [];
  labels = new Map<string, string[]>();
  private seq = 100;

  add(issue: Partial<IssueSnapshot> & { id: string }): IssueSnapshot {
    const full: IssueSnapshot = {
      key: `SAFE-${issue.id}`,
      projectKey: 'SAFE',
      issueTypeName: 'Report a hazard',
      labels: [],
      summary: '',
      descriptionText: '',
      reporterAccountId: 'acc-1',
      created: '2026-11-10T05:00:00.000Z',
      attachmentCount: 0,
      statusCategory: 'new',
      intake: null,
      ...issue,
    };
    this.issues.set(full.id, full);
    this.issues.set(full.key, full);
    return full;
  }
  async getIssue(idOrKey: string) {
    return this.issues.get(idOrKey) ?? null;
  }
  async createIssue(input: CreateIssueInput) {
    this.created.push(input);
    const id = String(++this.seq);
    this.add({ id, key: `SAFE-${id}`, projectKey: input.projectKey, issueTypeName: input.issueTypeName, labels: input.labels ?? [], summary: input.summary });
    return { id, key: `SAFE-${id}` };
  }
  async summariesWithLabels(projectKey: string, labels: string[]) {
    const unique = new Set(this.issues.values());
    return [...unique].filter((i) => i.projectKey === projectKey && labels.every((l) => i.labels.includes(l))).map((i) => i.summary);
  }
  async markDone(key: string) {
    const issue = this.issues.get(key);
    if (issue) {
      const done = { ...issue, statusCategory: 'done' as const };
      this.issues.set(issue.id, done);
      this.issues.set(issue.key, done);
    }
  }
  async addInternalComment(key: string, text: string) {
    this.internal.push({ key, text });
  }
  async addPublicReply(key: string, text: string) {
    this.publicReplies.push({ key, text });
  }
  async addLabels(key: string, labels: string[]) {
    this.labels.set(key, [...(this.labels.get(key) ?? []), ...labels]);
  }
  /** IntakeJiraPort, so QR intake and the demo seeder can share this fake. */
  async createRequest(input: { summary: string; description: string }) {
    const id = String(++this.seq);
    this.add({ id, key: `SAFE-${id}`, summary: input.summary, descriptionText: input.description, reporterAccountId: 'app' });
    return { id, key: `SAFE-${id}` };
  }
  async setIntakeProperty(key: string, value: import('../src/backend/jira/port').IntakeProperty) {
    const issue = this.issues.get(key)!;
    const updated = { ...issue, intake: value };
    this.issues.set(issue.id, updated);
    this.issues.set(issue.key, updated);
  }
  async setDescription(key: string, text: string) {
    const issue = this.issues.get(key)!;
    const updated = { ...issue, descriptionText: text };
    this.issues.set(issue.id, updated);
    this.issues.set(issue.key, updated);
  }
  async attachFile(key: string) {
    const issue = this.issues.get(key)!;
    const updated = { ...issue, attachmentCount: issue.attachmentCount + 1 };
    this.issues.set(issue.id, updated);
    this.issues.set(issue.key, updated);
  }
}
