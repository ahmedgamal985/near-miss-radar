/** What the app needs from Jira. Production adapter in ./forgeJira.ts. */

export const INTAKE_PROPERTY_KEY = 'near-miss-radar.intake';

/**
 * A small, non-sensitive copy stored on QR report issues for people reading
 * them in Jira. Never trusted by the app (anyone who can edit issues can write
 * it) and never contains the reporter pseudonym, text or anonymity.
 */
export interface IntakeProperty {
  siteId: string;
  zoneId: string | null;
  hazardHint: string | null;
  trackingCode: string | null;
  channel: 'qr' | 'portal';
}

export interface IssueSnapshot {
  id: string;
  key: string;
  projectKey: string;
  issueTypeName: string;
  labels: string[];
  summary: string;
  descriptionText: string;
  reporterAccountId: string | null;
  created: string;
  attachmentCount: number;
  statusCategory: 'new' | 'indeterminate' | 'done';
  intake: IntakeProperty | null;
}

export interface CreateIssueInput {
  projectKey: string;
  issueTypeName: string;
  summary: string;
  descriptionText: string;
  labels?: string[];
  /** Issue keys to link with "relates to". */
  relatesTo?: string[];
  properties?: Record<string, unknown>;
  /** Assign on creation; dropped if Jira won't accept the person. */
  assigneeAccountId?: string;
}

export interface JiraPort {
  getIssue(issueIdOrKey: string): Promise<IssueSnapshot | null>;
  createIssue(input: CreateIssueInput): Promise<{ id: string; key: string }>;
  /** Internal note visible to agents only (JSM), or a normal comment. */
  addInternalComment(issueKey: string, text: string): Promise<void>;
  /** Public reply visible to the JSM customer who raised the request. */
  addPublicReply(issueKey: string, text: string): Promise<void>;
  addLabels(issueKey: string, labels: string[]): Promise<void>;
}
