import type { HazardAnalysis, HazardCategory, RiskCluster, ShiftDefinition, Zone } from '../../core/types';
import type { AnalysisSource } from '../ai/analysis';
import {
  ConflictError,
  type ClusterEvent,
  type ClusterEventKind,
  type Repo,
  type ReportChannel,
  type ReportRecord,
  type ReportStatus,
  type SiteRecord,
  type StoredCluster,
} from './repo';

/** Minimal SQL port so the repository can be tested without Forge. */
export interface SqlPort {
  query<T>(statement: string, params?: unknown[]): Promise<T[]>;
  execute(statement: string, params?: unknown[]): Promise<{ affectedRows: number }>;
}

/** JSON columns may come back as strings or objects depending on the driver. */
function json<T>(v: unknown): T {
  return (typeof v === 'string' ? JSON.parse(v) : v) as T;
}
const bool = (v: unknown) => v === true || v === 1 || v === '1';

interface SiteRow {
  id: string;
  name: string;
  time_zone: string;
  project_key: string;
  intake_token: string;
  service_desk_id: string | null;
  request_type_id: string | null;
  zones: unknown;
  shifts: unknown;
  is_demo: unknown;
}
interface ReportRow {
  id: string;
  issue_key: string;
  site_id: string;
  zone_id: string | null;
  created_at: string;
  reporter_ref: string;
  anonymous: unknown;
  has_photo: unknown;
  channel: string;
  tracking_code: string | null;
  original_text: string;
  hazard_hint: string | null;
  analysis: unknown;
  analysis_source: string | null;
  status: string;
  cluster_id: string | null;
}
interface ClusterRow {
  data: unknown;
  version: number;
}
interface EventRow {
  cluster_id: string;
  kind: string;
  actor: string;
  detail: unknown;
  at: string;
}

const toSite = (r: SiteRow): SiteRecord => ({
  site: {
    id: r.id,
    name: r.name,
    timeZone: r.time_zone,
    zones: json<Zone[]>(r.zones),
    shifts: json<ShiftDefinition[]>(r.shifts),
  },
  projectKey: r.project_key,
  intakeToken: r.intake_token,
  serviceDeskId: r.service_desk_id,
  requestTypeId: r.request_type_id,
  isDemo: bool(r.is_demo),
});

const toReport = (r: ReportRow): ReportRecord => ({
  report: {
    id: r.id,
    siteId: r.site_id,
    zoneId: r.zone_id,
    createdAt: r.created_at,
    reporterRef: r.reporter_ref,
    anonymous: bool(r.anonymous),
    hasPhoto: bool(r.has_photo),
    analysis: json<HazardAnalysis>(r.analysis),
  },
  issueKey: r.issue_key,
  channel: r.channel as ReportChannel,
  trackingCode: r.tracking_code,
  originalText: r.original_text,
  hazardHint: r.hazard_hint as HazardCategory | null,
  analysisSource: r.analysis_source as AnalysisSource | null,
  status: r.status as ReportStatus,
  clusterId: r.cluster_id,
});

const toCluster = (r: ClusterRow): StoredCluster => ({ cluster: json<RiskCluster>(r.data), version: Number(r.version) });

const REPORT_COLUMNS =
  'id, issue_key, site_id, zone_id, created_at, reporter_ref, anonymous, has_photo, channel, tracking_code, original_text, hazard_hint, analysis, analysis_source, status, cluster_id';

export class SqlRepo implements Repo {
  constructor(private readonly db: SqlPort) {}

  async getSite(siteId: string) {
    const rows = await this.db.query<SiteRow>('SELECT * FROM sites WHERE id = ?', [siteId]);
    return rows[0] ? toSite(rows[0]) : null;
  }
  async getSiteByProject(projectKey: string) {
    const rows = await this.db.query<SiteRow>('SELECT * FROM sites WHERE project_key = ?', [projectKey]);
    return rows[0] ? toSite(rows[0]) : null;
  }
  async listSites() {
    return (await this.db.query<SiteRow>('SELECT * FROM sites ORDER BY name')).map(toSite);
  }
  async saveSite(rec: SiteRecord) {
    await this.db.execute(
      `INSERT INTO sites (id, name, time_zone, project_key, intake_token, service_desk_id, request_type_id, zones, shifts, is_demo, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), time_zone = VALUES(time_zone), project_key = VALUES(project_key),
         intake_token = VALUES(intake_token), service_desk_id = VALUES(service_desk_id),
         request_type_id = VALUES(request_type_id), zones = VALUES(zones), shifts = VALUES(shifts),
         is_demo = VALUES(is_demo), updated_at = VALUES(updated_at)`,
      [
        rec.site.id,
        rec.site.name,
        rec.site.timeZone,
        rec.projectKey,
        rec.intakeToken,
        rec.serviceDeskId,
        rec.requestTypeId,
        JSON.stringify(rec.site.zones),
        JSON.stringify(rec.site.shifts),
        rec.isDemo,
        new Date().toISOString(),
      ],
    );
  }
  async deleteSite(siteId: string) {
    await this.db.execute('DELETE FROM sites WHERE id = ?', [siteId]);
  }
  async deleteSiteData(siteId: string) {
    await this.db.execute('DELETE FROM cluster_events WHERE cluster_id IN (SELECT id FROM clusters WHERE site_id = ?)', [siteId]);
    await this.db.execute('DELETE FROM clusters WHERE site_id = ?', [siteId]);
    await this.db.execute('DELETE FROM reports WHERE site_id = ?', [siteId]);
    await this.db.execute('DELETE FROM sites WHERE id = ?', [siteId]);
  }

  async getReport(reportId: string) {
    const rows = await this.db.query<ReportRow>(`SELECT ${REPORT_COLUMNS} FROM reports WHERE id = ?`, [reportId]);
    return rows[0] ? toReport(rows[0]) : null;
  }
  async getReportByTrackingCode(code: string) {
    const rows = await this.db.query<ReportRow>(`SELECT ${REPORT_COLUMNS} FROM reports WHERE tracking_code = ?`, [code]);
    return rows[0] ? toReport(rows[0]) : null;
  }
  async getReports(reportIds: readonly string[]) {
    if (reportIds.length === 0) return [];
    const placeholders = reportIds.map(() => '?').join(', ');
    const rows = await this.db.query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM reports WHERE id IN (${placeholders})`,
      [...reportIds],
    );
    return rows.map(toReport);
  }
  async saveReport(rec: ReportRecord) {
    const r = rec.report;
    await this.db.execute(
      `INSERT INTO reports (${REPORT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE issue_key = VALUES(issue_key), zone_id = VALUES(zone_id), has_photo = VALUES(has_photo),
         original_text = VALUES(original_text), hazard_hint = VALUES(hazard_hint), analysis = VALUES(analysis),
         analysis_source = VALUES(analysis_source), status = VALUES(status), cluster_id = VALUES(cluster_id)`,
      [
        r.id,
        rec.issueKey,
        r.siteId,
        r.zoneId,
        r.createdAt,
        r.reporterRef,
        r.anonymous,
        r.hasPhoto,
        rec.channel,
        rec.trackingCode,
        rec.originalText,
        rec.hazardHint,
        JSON.stringify(r.analysis),
        rec.analysisSource,
        rec.status,
        rec.clusterId,
      ],
    );
  }

  async deleteReport(reportId: string) {
    await this.db.execute('DELETE FROM reports WHERE id = ?', [reportId]);
  }
  async purgeBefore(before: string) {
    const expired = `SELECT id FROM clusters WHERE
      (status IN ('resolved', 'dismissed') AND COALESCE(closed_at, last_seen) < ?)
      OR (status IN ('open', 'fixing') AND last_seen < ?)`;
    const res = await this.db.execute(
      `DELETE FROM reports WHERE (cluster_id IS NULL AND created_at < ?) OR cluster_id IN (${expired})`,
      [before, before, before],
    );
    await this.db.execute(`DELETE FROM cluster_events WHERE cluster_id IN (${expired})`, [before, before]);
    await this.db.execute(
      `DELETE FROM clusters WHERE (status IN ('resolved', 'dismissed') AND COALESCE(closed_at, last_seen) < ?)
         OR (status IN ('open', 'fixing') AND last_seen < ?)`,
      [before, before],
    );
    return res.affectedRows;
  }
  async listPendingReports(before: string, limit = 100) {
    const n = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = await this.db.query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM reports WHERE status = 'pending' AND created_at < ? ORDER BY created_at LIMIT ${n}`,
      [before],
    );
    return rows.map(toReport);
  }

  async listReports(siteId: string, since: string, limit = 500) {
    const n = Math.max(1, Math.min(2000, Math.floor(limit)));
    const rows = await this.db.query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM reports WHERE site_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ${n}`,
      [siteId, since],
    );
    return rows.map(toReport);
  }

  async getCluster(clusterId: string) {
    const rows = await this.db.query<ClusterRow>('SELECT data, version FROM clusters WHERE id = ?', [clusterId]);
    return rows[0] ? toCluster(rows[0]) : null;
  }
  async getClusterByFixIssue(issueKey: string) {
    const rows = await this.db.query<ClusterRow>('SELECT data, version FROM clusters WHERE fix_issue_key = ?', [issueKey]);
    return rows[0] ? toCluster(rows[0]) : null;
  }
  async listCandidateClusters(siteId: string, resolvedSince: string, seenSince: string) {
    const rows = await this.db.query<ClusterRow>(
      `SELECT data, version FROM clusters
       WHERE site_id = ? AND ((status = 'resolved' AND closed_at >= ?) OR (status <> 'resolved' AND last_seen >= ?))`,
      [siteId, resolvedSince, seenSince],
    );
    return rows.map(toCluster);
  }
  async listClosedClusters(siteId: string, since: string, limit = 500) {
    const n = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = await this.db.query<ClusterRow>(
      `SELECT data, version FROM clusters WHERE site_id = ? AND status IN ('resolved', 'dismissed') AND closed_at >= ?
       ORDER BY closed_at DESC LIMIT ${n}`,
      [siteId, since],
    );
    return rows.map(toCluster);
  }
  async listClusters(siteId: string, opts: { includeClosed?: boolean; limit?: number } = {}) {
    const limit = Math.max(1, Math.min(1000, Math.floor(opts.limit ?? 200)));
    const statusFilter = opts.includeClosed ? '' : "AND status IN ('open', 'fixing')";
    const rows = await this.db.query<ClusterRow>(
      `SELECT data, version FROM clusters WHERE site_id = ? ${statusFilter}
       ORDER BY risk_score DESC, last_seen DESC LIMIT ${limit}`,
      [siteId],
    );
    return rows.map(toCluster);
  }
  async saveCluster(c: RiskCluster, expectedVersion: number) {
    const data = JSON.stringify(c);
    if (expectedVersion === 0) {
      try {
        await this.db.execute(
          `INSERT INTO clusters (id, site_id, status, risk_score, risk_level, last_seen, closed_at, fix_issue_key, data, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [c.id, c.siteId, c.status, c.risk.score, c.risk.level, c.lastSeen, c.closedAt, c.fixIssueKey, data],
        );
      } catch (err) {
        if (/duplicate/i.test(String(err))) throw new ConflictError(`Cluster ${c.id} already exists.`);
        throw err;
      }
      return 1;
    }
    const res = await this.db.execute(
      `UPDATE clusters SET status = ?, risk_score = ?, risk_level = ?, last_seen = ?, closed_at = ?, fix_issue_key = ?,
         data = ?, version = version + 1
       WHERE id = ? AND version = ?`,
      [c.status, c.risk.score, c.risk.level, c.lastSeen, c.closedAt, c.fixIssueKey, data, c.id, expectedVersion],
    );
    if (res.affectedRows !== 1) throw new ConflictError(`Cluster ${c.id} changed since it was read.`);
    return expectedVersion + 1;
  }

  async deleteCluster(clusterId: string) {
    await this.db.execute('DELETE FROM cluster_events WHERE cluster_id = ?', [clusterId]);
    await this.db.execute('DELETE FROM clusters WHERE id = ?', [clusterId]);
  }

  async addEvent(e: ClusterEvent) {
    await this.db.execute('INSERT INTO cluster_events (cluster_id, kind, actor, detail, at) VALUES (?, ?, ?, ?, ?)', [
      e.clusterId,
      e.kind,
      e.actor,
      JSON.stringify(e.detail),
      e.at,
    ]);
  }
  async listEvents(clusterId: string) {
    const rows = await this.db.query<EventRow>(
      'SELECT cluster_id, kind, actor, detail, at FROM cluster_events WHERE cluster_id = ? ORDER BY id',
      [clusterId],
    );
    return rows.map((r) => ({
      clusterId: r.cluster_id,
      kind: r.kind as ClusterEventKind,
      actor: r.actor,
      detail: json<Record<string, unknown>>(r.detail),
      at: r.at,
    }));
  }
}

/** Production adapter over @forge/sql. */
export async function forgeSqlPort(): Promise<SqlPort> {
  const { sql } = await import('@forge/sql');
  return {
    async query<T>(statement: string, params: unknown[] = []) {
      const res = await sql.prepare<T>(statement).bindParams(...params).execute();
      return res.rows as T[];
    },
    async execute(statement: string, params: unknown[] = []) {
      const res = await sql.prepare<{ affectedRows: number }>(statement).bindParams(...params).execute();
      const rows = res.rows as unknown as { affectedRows?: number };
      return { affectedRows: Number(rows?.affectedRows ?? 0) };
    },
  };
}
