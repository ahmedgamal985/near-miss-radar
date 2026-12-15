/**
 * Forge SQL (TiDB, MySQL-compatible) schema. Migrations are append-only:
 * never edit a released statement, add a new one instead.
 * Timestamps are stored as ISO-8601 UTC strings (CHAR(24)) so they sort and
 * compare correctly as text and never shift with server time zones.
 */
export const MIGRATIONS: ReadonlyArray<readonly [name: string, statement: string]> = [
  [
    'v001_create_sites',
    `CREATE TABLE IF NOT EXISTS sites (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      time_zone VARCHAR(64) NOT NULL,
      project_key VARCHAR(32) NOT NULL,
      intake_token CHAR(32) NOT NULL,
      service_desk_id VARCHAR(32) NULL,
      request_type_id VARCHAR(32) NULL,
      zones JSON NOT NULL,
      shifts JSON NOT NULL,
      is_demo BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at CHAR(24) NOT NULL,
      UNIQUE KEY uq_sites_project (project_key)
    )`,
  ],
  [
    'v002_create_reports',
    `CREATE TABLE IF NOT EXISTS reports (
      id VARCHAR(32) NOT NULL PRIMARY KEY,
      issue_key VARCHAR(32) NOT NULL,
      site_id VARCHAR(64) NOT NULL,
      zone_id VARCHAR(64) NULL,
      created_at CHAR(24) NOT NULL,
      reporter_ref VARCHAR(128) NOT NULL,
      anonymous BOOLEAN NOT NULL,
      has_photo BOOLEAN NOT NULL,
      channel VARCHAR(16) NOT NULL,
      tracking_code VARCHAR(16) NULL,
      original_text TEXT NOT NULL,
      hazard_hint VARCHAR(32) NULL,
      analysis JSON NOT NULL,
      analysis_source VARCHAR(16) NULL,
      status VARCHAR(16) NOT NULL,
      cluster_id VARCHAR(64) NULL,
      UNIQUE KEY uq_reports_tracking (tracking_code),
      KEY ix_reports_site_time (site_id, created_at),
      KEY ix_reports_cluster (cluster_id)
    )`,
  ],
  [
    'v003_create_clusters',
    `CREATE TABLE IF NOT EXISTS clusters (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      site_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL,
      risk_score INT NOT NULL,
      risk_level VARCHAR(16) NOT NULL,
      last_seen CHAR(24) NOT NULL,
      closed_at CHAR(24) NULL,
      fix_issue_key VARCHAR(32) NULL,
      data JSON NOT NULL,
      version INT NOT NULL,
      KEY ix_clusters_site_status (site_id, status, risk_score),
      KEY ix_clusters_fix (fix_issue_key)
    )`,
  ],
  [
    'v004_create_events',
    `CREATE TABLE IF NOT EXISTS cluster_events (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      cluster_id VARCHAR(64) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      actor VARCHAR(128) NOT NULL,
      detail JSON NOT NULL,
      at CHAR(24) NOT NULL,
      KEY ix_events_cluster (cluster_id, id)
    )`,
  ],
  // The app stores no Atlassian account ids (Dec 2026). This one-time cleanup removes the ones earlier
  // versions wrote in the risk history; reports are cleaned in code (db/cleanup.ts), since Forge SQL
  // does not allow SHA2 in app queries.
  [
    'v005_events_without_account_ids',
    // The risk history now records only that a person acted; which account is in Jira's own history.
    `UPDATE cluster_events SET actor = 'user' WHERE actor NOT IN ('system', 'user')`,
  ],
];
