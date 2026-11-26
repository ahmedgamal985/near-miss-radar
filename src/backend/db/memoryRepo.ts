import type { RiskCluster } from '../../core/types';
import {
  ConflictError,
  type ClusterEvent,
  type Repo,
  type ReportRecord,
  type SiteRecord,
  type StoredCluster,
} from './repo';

const clone = <T>(v: T): T => structuredClone(v);

/** In-memory Repo with the same semantics as the SQL one. For tests and local runs. */
export class MemoryRepo implements Repo {
  sites = new Map<string, SiteRecord>();
  reports = new Map<string, ReportRecord>();
  clusters = new Map<string, StoredCluster>();
  events: ClusterEvent[] = [];

  async getSite(siteId: string) {
    const s = this.sites.get(siteId);
    return s ? clone(s) : null;
  }
  async getSiteByProject(projectKey: string) {
    const s = [...this.sites.values()].find((r) => r.projectKey === projectKey);
    return s ? clone(s) : null;
  }
  async listSites() {
    return [...this.sites.values()].map(clone).sort((a, b) => a.site.name.localeCompare(b.site.name));
  }
  async saveSite(record: SiteRecord) {
    this.sites.set(record.site.id, clone(record));
  }
  async deleteSite(siteId: string) {
    this.sites.delete(siteId);
  }
  async deleteSiteData(siteId: string) {
    const clusterIds = new Set([...this.clusters.values()].filter((c) => c.cluster.siteId === siteId).map((c) => c.cluster.id));
    this.events = this.events.filter((e) => !clusterIds.has(e.clusterId));
    for (const id of clusterIds) this.clusters.delete(id);
    for (const [id, r] of this.reports) if (r.report.siteId === siteId) this.reports.delete(id);
    this.sites.delete(siteId);
  }

  async getReport(reportId: string) {
    const r = this.reports.get(reportId);
    return r ? clone(r) : null;
  }
  async getReportByTrackingCode(code: string) {
    const r = [...this.reports.values()].find((x) => x.trackingCode === code);
    return r ? clone(r) : null;
  }
  async getReports(reportIds: readonly string[]) {
    return reportIds.map((id) => this.reports.get(id)).filter((r): r is ReportRecord => !!r).map(clone);
  }
  async saveReport(record: ReportRecord) {
    this.reports.set(record.report.id, clone(record));
  }

  async deleteReport(reportId: string) {
    this.reports.delete(reportId);
  }
  async purgeBefore(before: string) {
    const expired = new Set(
      [...this.clusters.values()]
        .filter(({ cluster: c }) =>
          c.status === 'resolved' || c.status === 'dismissed' ? (c.closedAt ?? c.lastSeen) < before : c.lastSeen < before,
        )
        .map(({ cluster: c }) => c.id),
    );
    let n = 0;
    for (const [id, r] of this.reports) {
      if ((r.clusterId === null && r.report.createdAt < before) || (r.clusterId !== null && expired.has(r.clusterId))) {
        this.reports.delete(id);
        n++;
      }
    }
    for (const id of expired) this.clusters.delete(id);
    this.events = this.events.filter((e) => !expired.has(e.clusterId));
    return n;
  }
  async listPendingReports(before: string, limit = 100) {
    return [...this.reports.values()]
      .filter((r) => r.status === 'pending' && r.report.createdAt < before)
      .slice(0, limit)
      .map(clone);
  }

  async listReports(siteId: string, since: string, limit = 500) {
    return [...this.reports.values()]
      .filter((r) => r.report.siteId === siteId && r.report.createdAt >= since)
      .sort((a, b) => b.report.createdAt.localeCompare(a.report.createdAt))
      .slice(0, limit)
      .map(clone);
  }

  async getCluster(clusterId: string) {
    const c = this.clusters.get(clusterId);
    return c ? clone(c) : null;
  }
  async getClusterByFixIssue(issueKey: string) {
    const c = [...this.clusters.values()].find((x) => x.cluster.fixIssueKey === issueKey);
    return c ? clone(c) : null;
  }
  async listCandidateClusters(siteId: string, resolvedSince: string, seenSince: string) {
    return [...this.clusters.values()]
      .filter(
        ({ cluster: c }) =>
          c.siteId === siteId &&
          (c.status === 'resolved' ? c.closedAt !== null && c.closedAt >= resolvedSince : c.lastSeen >= seenSince),
      )
      .map(clone);
  }
  async listClosedClusters(siteId: string, since: string, limit = 500) {
    return [...this.clusters.values()]
      .filter(({ cluster: c }) => c.siteId === siteId && (c.status === 'resolved' || c.status === 'dismissed') && (c.closedAt ?? '') >= since)
      .sort((a, b) => (b.cluster.closedAt ?? '').localeCompare(a.cluster.closedAt ?? ''))
      .slice(0, limit)
      .map(clone);
  }
  async listClusters(siteId: string, opts: { includeClosed?: boolean; limit?: number } = {}) {
    return [...this.clusters.values()]
      .filter(({ cluster: c }) => c.siteId === siteId && (opts.includeClosed || c.status === 'open' || c.status === 'fixing'))
      .sort((a, b) => b.cluster.risk.score - a.cluster.risk.score || b.cluster.lastSeen.localeCompare(a.cluster.lastSeen))
      .slice(0, opts.limit ?? 200)
      .map(clone);
  }
  async saveCluster(cluster: RiskCluster, expectedVersion: number) {
    const current = this.clusters.get(cluster.id);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== expectedVersion) {
      throw new ConflictError(`Cluster ${cluster.id} changed (expected v${expectedVersion}, found v${currentVersion}).`);
    }
    const version = currentVersion + 1;
    this.clusters.set(cluster.id, { cluster: clone(cluster), version });
    return version;
  }

  async deleteCluster(clusterId: string) {
    this.clusters.delete(clusterId);
    this.events = this.events.filter((e) => e.clusterId !== clusterId);
  }

  async addEvent(event: ClusterEvent) {
    this.events.push(clone(event));
  }
  async listEvents(clusterId: string) {
    return this.events.filter((e) => e.clusterId === clusterId).map(clone);
  }
}
