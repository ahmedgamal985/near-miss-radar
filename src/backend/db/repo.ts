import type { AnalysisSource } from '../ai/analysis';
import type { HazardCategory, Report, RiskCluster, Site } from '../../core/types';

export type ReportChannel = 'qr' | 'portal';
export type ReportStatus = 'pending' | 'analyzed';

/** Everything we keep about a report besides the Jira issue itself. */
export interface ReportRecord {
  report: Report;
  issueKey: string;
  channel: ReportChannel;
  /** Random code shown to anonymous QR reporters. Null for portal reports. */
  trackingCode: string | null;
  /** What the worker typed, kept so a report can be re-analyzed. */
  originalText: string;
  hazardHint: HazardCategory | null;
  analysisSource: AnalysisSource | null;
  status: ReportStatus;
  clusterId: string | null;
}

export interface SiteRecord {
  site: Site;
  /** Jira project the reports and fix tasks live in. */
  projectKey: string;
  /** Capability token embedded in this site's QR codes. */
  intakeToken: string;
  /** JSM service desk and request type used for QR reports (null until set up). */
  serviceDeskId: string | null;
  requestTypeId: string | null;
  isDemo: boolean;
}

export interface StoredCluster {
  cluster: RiskCluster;
  /** Optimistic concurrency version. */
  version: number;
}

export type ClusterEventKind =
  | 'created'
  | 'joined'
  | 'escalated'
  | 'fix_started'
  | 'resolved'
  | 'dismissed'
  | 'reopened'
  | 'recurred';

export interface ClusterEvent {
  clusterId: string;
  kind: ClusterEventKind;
  /** "user" (a person acted; which account is in Jira's own history) or "system". No account ids. */
  actor: string;
  detail: Record<string, unknown>;
  at: string;
}

export class ConflictError extends Error {
  override name = 'ConflictError';
}

/** Storage port. Production uses Forge SQL; tests use the in-memory version. */
export interface Repo {
  getSite(siteId: string): Promise<SiteRecord | null>;
  getSiteByProject(projectKey: string): Promise<SiteRecord | null>;
  listSites(): Promise<SiteRecord[]>;
  saveSite(record: SiteRecord): Promise<void>;
  deleteSite(siteId: string): Promise<void>;
  /** Delete a site and every report, risk and event that belongs to it. */
  deleteSiteData(siteId: string): Promise<void>;

  getReport(reportId: string): Promise<ReportRecord | null>;
  getReportByTrackingCode(code: string): Promise<ReportRecord | null>;
  getReports(reportIds: readonly string[]): Promise<ReportRecord[]>;
  saveReport(record: ReportRecord): Promise<void>;
  deleteReport(reportId: string): Promise<void>;
  /**
   * Retention: delete reports with no risk filed before `before`, plus risks
   * (with their reports and events) closed before `before` or open but silent since then.
   */
  purgeBefore(before: string): Promise<number>;
  /** Reports still waiting for analysis, filed before `before` (for re-queueing). */
  listPendingReports(before: string, limit?: number): Promise<ReportRecord[]>;
  /** Reports for a site created at or after `since`, newest first. */
  listReports(siteId: string, since: string, limit?: number): Promise<ReportRecord[]>;

  getCluster(clusterId: string): Promise<StoredCluster | null>;
  getClusterByFixIssue(issueKey: string): Promise<StoredCluster | null>;
  /** Clusters a new report could join: not resolved, or resolved since `resolvedSince`. */
  /** Risks a new report could join: resolved since `resolvedSince`, or not resolved and seen since `seenSince`. */
  listCandidateClusters(siteId: string, resolvedSince: string, seenSince: string): Promise<StoredCluster[]>;
  /** Resolved or dismissed risks closed since `since`. */
  listClosedClusters(siteId: string, since: string, limit?: number): Promise<StoredCluster[]>;
  listClusters(siteId: string, opts?: { includeClosed?: boolean; limit?: number }): Promise<StoredCluster[]>;
  /**
   * Insert (expectedVersion 0) or update a cluster. Throws ConflictError if
   * someone else changed it since it was read.
   */
  saveCluster(cluster: RiskCluster, expectedVersion: number): Promise<number>;
  deleteCluster(clusterId: string): Promise<void>;

  addEvent(event: ClusterEvent): Promise<void>;
  listEvents(clusterId: string): Promise<ClusterEvent[]>;
}
