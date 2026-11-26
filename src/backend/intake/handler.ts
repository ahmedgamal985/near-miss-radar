import { fallbackAnalysis } from '../ai/analysis';
import { CATEGORY_LABEL } from '../../core/recommend';
import type { Repo, SiteRecord } from '../db/repo';
import type { IntakeProperty } from '../jira/port';
import { SECURITY_HEADERS, messagePage, reportPage, statusPage, type PublicStatus } from './page';
import {
  MAX_BODY_CHARS,
  MAX_TEXT,
  SubmissionSchema,
  TRACKING_CODE,
  decodePhoto,
  newTrackingCode,
  cleanName,
  photoMatchesType,
  reporterKey,
  tokenMatches,
} from './submission';

export interface WebRequest {
  method: string;
  queryParameters?: Record<string, string[] | undefined>;
  body?: string;
}
export interface WebResponse {
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
}

/** Jira calls the intake needs. Production adapter runs as the app. */
export interface IntakeJiraPort {
  createRequest(input: { serviceDeskId: string; requestTypeId: string; summary: string; description: string }): Promise<{ id: string; key: string }>;
  setIntakeProperty(issueKey: string, value: IntakeProperty): Promise<void>;
  /** Replace the description with plain document text (no wiki markup is ever interpreted). */
  setDescription(issueKey: string, text: string): Promise<void>;
  attachFile(issueKey: string, file: { bytes: Buffer; contentType: string; filename: string }): Promise<void>;
}

export interface IntakeDeps {
  repo: Repo;
  jira: IntakeJiraPort;
  /** Queue the report for analysis. Reports from one site are processed one at a time. */
  enqueue(issueId: string, siteId: string): Promise<void>;
  /** Fixed-window rate limit: false when `bucket` has used up `max` in the window. */
  allow(bucket: string, max: number): Promise<boolean>;
  /** Remembers a submission id so a retried send returns the same report instead of a duplicate. */
  rememberSubmission?(key: string, trackingCode?: string): Promise<string | null>;
  now: () => Date;
  newCode?: () => string;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

/** Per phone: enough for real use, stops one person flooding a site. */
export const DEVICE_LIMIT = 5;
/** Per site: a busy site's real volume, with headroom. */
export const SITE_LIMIT = 300;
export const STATUS_PER_CODE_LIMIT = 30;
export const STATUS_SITE_LIMIT = 3000;

const html = (statusCode: number, body: string): WebResponse => ({ statusCode, headers: SECURITY_HEADERS, body });
const jsonRes = (statusCode: number, data: unknown): WebResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json; charset=utf-8'], 'Cache-Control': ['no-store'], 'X-Content-Type-Options': ['nosniff'] },
  body: JSON.stringify(data),
});
const q = (req: WebRequest, name: string) => req.queryParameters?.[name]?.[0] ?? '';

const NOT_FOUND_TITLE = 'This link is not valid';
const NOT_FOUND_TEXT = 'Scan the QR code posted on site again, or ask your supervisor for a new one.';

async function authorizedSite(deps: IntakeDeps, siteId: string, token: string): Promise<SiteRecord | null> {
  if (!siteId || !token) return null;
  const rec = await deps.repo.getSite(siteId);
  // Same response for unknown site and wrong token: nothing to probe.
  return rec && tokenMatches(token, rec.intakeToken) ? rec : null;
}

export async function publicStatusFor(deps: Pick<IntakeDeps, 'repo'>, siteId: string, code: string): Promise<PublicStatus | null> {
  const rec = await deps.repo.getReportByTrackingCode(code);
  if (!rec || rec.report.siteId !== siteId) return null;
  if (rec.status === 'pending') return 'received';
  if (!rec.clusterId) return rec.report.analysis.isHazard ? 'reviewing' : 'closed';
  const c = await deps.repo.getCluster(rec.clusterId);
  switch (c?.cluster.status) {
    case 'fixing':
      return 'fixing';
    case 'resolved':
      // A report filed after the fix is still waiting for its own fix.
      return c.cluster.closedAt && rec.report.createdAt <= c.cluster.closedAt ? 'fixed' : 'reviewing';
    case 'dismissed':
      return 'closed';
    default:
      return 'reviewing';
  }
}

export async function handleIntake(deps: IntakeDeps, req: WebRequest): Promise<WebResponse> {
  try {
    if (req.method === 'GET') return await handleGet(deps, req);
    if (req.method === 'POST') return await handlePost(deps, req);
    return jsonRes(405, { error: 'Method not allowed.' });
  } catch (err) {
    deps.log?.('intake failed', { error: err instanceof Error ? err.message : String(err) });
    return req.method === 'POST'
      ? jsonRes(500, { error: "Your report couldn't be sent. Try again in a minute." })
      : html(500, messagePage('Something went wrong', 'Try again in a minute.'));
  }
}

async function handleGet(deps: IntakeDeps, req: WebRequest): Promise<WebResponse> {
  const site = await authorizedSite(deps, q(req, 'site'), q(req, 't'));
  if (!site) return html(404, messagePage(NOT_FOUND_TITLE, NOT_FOUND_TEXT));
  const status = q(req, 'status').toUpperCase();
  if (status) {
    if (!(await deps.allow(`st:${status.slice(0, 6)}`, STATUS_PER_CODE_LIMIT)) || !(await deps.allow(`status:${site.site.id}`, STATUS_SITE_LIMIT))) {
      return html(429, messagePage('Too many requests', 'Wait a minute and try again.'));
    }
    const valid = TRACKING_CODE.test(status);
    return html(200, statusPage(site.site, status, valid ? await publicStatusFor(deps, site.site.id, status) : null));
  }
  const zone = q(req, 'zone');
  return html(200, reportPage(site.site, site.site.zones.some((z) => z.id === zone) ? zone : null));
}

async function handlePost(deps: IntakeDeps, req: WebRequest): Promise<WebResponse> {
  const raw = req.body ?? '';
  if (raw.length > MAX_BODY_CHARS) return jsonRes(413, { error: 'That photo is too large. Try again without it.' });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonRes(400, { error: 'Invalid submission.' });
  }
  const parsed = SubmissionSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Invalid submission.';
    return jsonRes(400, { error: message.startsWith('Invalid') || message.includes('expected') ? 'Invalid submission.' : message });
  }
  const siteRec = await authorizedSite(deps, parsed.data.site, parsed.data.t);
  if (!siteRec) return jsonRes(404, { error: NOT_FOUND_TITLE + '. ' + NOT_FOUND_TEXT });

  // "Still there?": a fixed hazard is back. File it as a new report for the same place and
  // hazard, with the original words, so it joins the closed risk and reopens it as a recurrence.
  let s = parsed.data;
  if (s.stillThere) {
    const original = await deps.repo.getReportByTrackingCode(s.stillThere);
    if (!original || original.report.siteId !== siteRec.site.id || (await publicStatusFor(deps, siteRec.site.id, s.stillThere)) !== 'fixed') {
      return jsonRes(409, { error: 'This report is not marked as fixed, so there is nothing to reopen. Send a new report instead.' });
    }
    const words = original.originalText.trim();
    s = {
      ...s,
      zone: original.report.zoneId,
      hazard: original.hazardHint,
      text: `Still there after the fix (report ${s.stillThere}).${words ? ` ${words}` : ''}`.slice(0, MAX_TEXT),
      anonymous: true,
      name: '',
    };
  }
  if (!siteRec.serviceDeskId || !siteRec.requestTypeId) {
    return jsonRes(503, { error: 'Reporting is not set up for this site yet. Tell your supervisor.' });
  }
  const deviceKey = reporterKey(s.device, siteRec.intakeToken)!;
  // Validate everything first: only well-formed reports count against the limits.
  const photo = s.photo ? decodePhoto(s.photo) : null;
  if (photo && !photoMatchesType(photo.bytes, photo.contentType)) {
    return jsonRes(400, { error: 'Photo must be a JPEG, PNG or WebP image.' });
  }
  // A retried send (e.g. after a timeout) returns the report already filed.
  // Bound to the phone too, so a leaked id cannot fetch someone else's tracking code.
  const submissionKey = s.submission ? `sub:${siteRec.site.id}:${deviceKey.slice(0, 32)}:${s.submission}` : null;
  if (submissionKey && deps.rememberSubmission) {
    const already = await deps.rememberSubmission(submissionKey).catch(() => null);
    if (already) return jsonRes(201, { trackingCode: already });
  }
  if (!(await deps.allow(`dev:${deviceKey}`, DEVICE_LIMIT)) || !(await deps.allow(`site:${siteRec.site.id}`, SITE_LIMIT))) {
    return jsonRes(429, { error: 'Too many reports right now. Wait a few minutes and try again.' });
  }

  const site = siteRec.site;
  const zone = s.zone ? site.zones.find((z) => z.id === s.zone) ?? null : null;
  const text = s.text.trim();
  const newCode = deps.newCode ?? newTrackingCode;
  let trackingCode = newCode();
  for (let i = 0; i < 5 && (await deps.repo.getReportByTrackingCode(trackingCode)); i++) trackingCode = newCode();

  const what = s.hazard ? CATEGORY_LABEL[s.hazard] : 'Hazard';
  const snippet = text ? `: ${text.replace(/\s+/g, ' ').slice(0, 60)}${text.length > 60 ? '...' : ''}` : '';
  const summary = `${what} at ${zone?.name ?? 'unknown location'}${snippet}`.slice(0, 250);
  const name = cleanName(s.name);
  const anonymous = s.anonymous || !name;
  const reporterLine = anonymous ? 'Reported anonymously via QR code.' : `Reported via QR code by ${name}.`;
  // The request is created with fixed text; the worker's words are added as
  // plain document text below, so nothing they type is ever read as markup.
  const fullText = [text || '(No text. See photo or hazard type.)', '', reporterLine, `Tracking code: ${trackingCode}`].join('\n');

  const issue = await deps.jira.createRequest({
    serviceDeskId: siteRec.serviceDeskId,
    requestTypeId: siteRec.requestTypeId,
    summary,
    description: `Near-miss report via QR code. Tracking code: ${trackingCode}`,
  });

  // Save the trusted record immediately, before anything else can fail or race.
  await deps.repo.saveReport({
    report: {
      id: issue.id,
      siteId: site.id,
      zoneId: zone?.id ?? null,
      createdAt: deps.now().toISOString(),
      reporterRef: `qr:${deviceKey}`,
      anonymous,
      hasPhoto: photo !== null,
      analysis: fallbackAnalysis({ text, hazardHint: s.hazard, zoneName: zone?.name ?? null, hasPhoto: photo !== null }),
    },
    issueKey: issue.key,
    channel: 'qr',
    trackingCode,
    originalText: text,
    hazardHint: s.hazard,
    analysisSource: null,
    status: 'pending',
    clusterId: null,
  });
  if (submissionKey && deps.rememberSubmission) await deps.rememberSubmission(submissionKey, trackingCode).catch(() => null);

  // Everything below is best-effort: the report is already safe.
  const bestEffort = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
      return true;
    } catch (err) {
      deps.log?.(`${what} failed`, { issue: issue.key, error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  };
  await bestEffort('description', () => deps.jira.setDescription(issue.key, fullText));
  if (photo && !(await bestEffort('photo upload', () => deps.jira.attachFile(issue.key, photo)))) {
    const rec = await deps.repo.getReport(issue.id);
    if (rec) await deps.repo.saveReport({ ...rec, report: { ...rec.report, hasPhoto: false } });
  }
  const property: IntakeProperty = { siteId: site.id, zoneId: zone?.id ?? null, hazardHint: s.hazard, trackingCode, channel: 'qr' };
  await bestEffort('intake property', () => deps.jira.setIntakeProperty(issue.key, property));
  await deps.enqueue(issue.id, site.id);
  return jsonRes(201, { trackingCode });
}
