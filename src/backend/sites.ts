import { z } from 'zod';
import { normalizeText } from '../core/text';
import { validateSite } from '../core/site';
import type { HazardCategory, Site } from '../core/types';
import type { Repo, SiteRecord } from './db/repo';
import type { IntakeJiraPort } from './intake/handler';
import { fallbackAnalysis } from './ai/analysis';
import { newIntakeToken, newTrackingCode } from './intake/submission';
import type { CreateIssueInput, IntakeProperty } from './jira/port';
import { FIX_TASK_LABEL } from './pipeline/processReport';

export class ValidationError extends Error {
  override name = 'ValidationError';
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
  }
}

const ZoneInput = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1, 'Every zone needs a name.').max(60),
  aliases: z.array(z.string().trim().max(60)).max(10).default([]),
  plan: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) }).nullable().optional(),
});
const ShiftInput = z.object({
  id: z.string().max(32).optional(),
  name: z.string().trim().min(1).max(30),
  startHour: z.number().int().min(0).max(23),
});
export const SiteInput = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1, 'Give the site a name.').max(120),
  timeZone: z.string().min(1).max(64),
  projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/, 'Pick a Jira project.'),
  serviceDeskId: z.string().max(32).nullable(),
  requestTypeId: z.string().max(32).nullable(),
  zones: z.array(ZoneInput).min(1, 'Add at least one zone.').max(60),
  shifts: z.array(ShiftInput).max(6),
});
export type SiteInput = z.infer<typeof SiteInput>;

export function slug(text: string, fallback: string): string {
  const s = normalizeText(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || fallback;
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  taken.add(id);
  return id;
}

/** Create or update a site. Keeps the QR token stable unless rotated. */
export async function saveSiteSettings(repo: Repo, raw: unknown, opts: { isDemo?: boolean } = {}): Promise<SiteRecord> {
  const parsed = SiteInput.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map((i) => i.message));
  const input = parsed.data;

  const existing = input.id ? await repo.getSite(input.id) : null;
  if (input.id && !existing) throw new ValidationError(['That site no longer exists.']);
  const sameProject = await repo.getSiteByProject(input.projectKey);
  if (sameProject && sameProject.site.id !== input.id) {
    throw new ValidationError([`Project ${input.projectKey} is already used by "${sameProject.site.name}".`]);
  }

  let siteId = existing?.site.id;
  if (!siteId) {
    const takenSites = new Set((await repo.listSites()).map((s) => s.site.id));
    siteId = uniqueId(slug(input.name, 'site'), takenSites);
  }
  const zoneIds = new Set<string>();
  const shiftIds = new Set<string>();
  // Keep existing ids so printed QR codes and history stay valid.
  for (const z of input.zones) if (z.id) zoneIds.add(z.id);
  for (const s of input.shifts) if (s.id) shiftIds.add(s.id);

  const site: Site = {
    id: siteId,
    name: input.name,
    timeZone: input.timeZone,
    zones: input.zones.map((z, i) => ({
      id: z.id ?? uniqueId(slug(z.name, `zone-${i + 1}`), zoneIds),
      name: z.name,
      aliases: z.aliases.filter(Boolean),
      ...(z.plan ? { plan: { x: Math.round(z.plan.x * 10) / 10, y: Math.round(z.plan.y * 10) / 10 } } : {}),
    })),
    shifts: input.shifts.map((s, i) => ({ id: s.id ?? uniqueId(slug(s.name, `shift-${i + 1}`), shiftIds), name: s.name, startHour: s.startHour })),
  };
  const problems = validateSite(site);
  if (problems.length) throw new ValidationError(problems);

  const record: SiteRecord = {
    site,
    projectKey: input.projectKey,
    intakeToken: existing?.intakeToken ?? newIntakeToken(),
    serviceDeskId: input.serviceDeskId,
    requestTypeId: input.requestTypeId,
    isDemo: opts.isDemo ?? existing?.isDemo ?? false,
  };
  await repo.saveSite(record);
  return record;
}

/** Invalidate every printed QR code for a site (e.g. after a link leaked). */
export async function rotateIntakeToken(repo: Repo, siteId: string): Promise<SiteRecord> {
  const rec = await repo.getSite(siteId);
  if (!rec) throw new ValidationError(['That site no longer exists.']);
  const updated = { ...rec, intakeToken: newIntakeToken() };
  await repo.saveSite(updated);
  return updated;
}

export function qrLinks(baseUrl: string, rec: SiteRecord): { site: string; zones: Array<{ zoneId: string; name: string; url: string }> } {
  const u = (extra: Record<string, string>) => {
    const url = new URL(baseUrl);
    url.searchParams.set('site', rec.site.id);
    url.searchParams.set('t', rec.intakeToken);
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    return url.toString();
  };
  return { site: u({}), zones: rec.site.zones.map((z) => ({ zoneId: z.id, name: z.name, url: u({ zone: z.id }) })) };
}

export const DEMO_SITE = {
  name: 'Marina Tower (demo)',
  timeZone: 'Asia/Dubai',
  zones: [
    { name: 'Gate 4', aliases: ['بوابة 4', 'gate four', 'گیٹ 4'], plan: { x: 13, y: 80 } },
    { name: 'Crane area', aliases: ['tower crane', 'منطقة الونش'], plan: { x: 47, y: 34 } },
    { name: 'Floor 3', aliases: ['level 3', 'الدور الثالث'], plan: { x: 76, y: 36 } },
    { name: 'Warehouse', aliases: ['store', 'المخزن', 'گودام'], plan: { x: 17, y: 30 } },
    { name: 'Parking', aliases: ['car park', 'الجراج'], plan: { x: 78, y: 82 } },
  ],
  shifts: [
    { name: 'Morning', startHour: 6 },
    { name: 'Evening', startHour: 14 },
    { name: 'Night', startHour: 22 },
  ],
};

interface DemoReport {
  zone: string;
  hazard: HazardCategory | null;
  text: string;
  daysAgo: number;
  hour: number;
  anonymous: boolean;
}

/**
 * A realistic week on site. Times are site-local hours. The three Gate 4 reports fall on the
 * evening, night and morning shifts, so the story shows three people, three shifts, three languages.
 * They come 31 h and then 11 h apart, so the story also shows reports coming in faster, and Gate 4
 * stays the top risk, at High, whatever hour the demo is loaded.
 */
const DEMO_REPORTS: DemoReport[] = [
  { zone: 'gate-4', hazard: 'fall', text: 'السقالة عند البوابة ٤ بتتهز لما حد بيطلع عليها', daysAgo: 3, hour: 16, anonymous: false },
  { zone: 'gate-4', hazard: null, text: 'گیٹ 4 والے سکیفولڈ سے ایک کیل باہر نکلی ہوئی ہے', daysAgo: 2, hour: 23, anonymous: false },
  { zone: 'gate-4', hazard: 'fall', text: 'Plank on the scaffold steps at gate 4 is cracked. I nearly slipped.', daysAgo: 1, hour: 10, anonymous: true },
  { zone: 'crane-area', hazard: 'struck_by', text: 'Load swung over the walkway during the lift, nobody was stopping people.', daysAgo: 2, hour: 9, anonymous: true },
  { zone: 'crane-area', hazard: 'struck_by', text: 'क्रेन का लोड लोगों के ऊपर से गुजर रहा था', daysAgo: 1, hour: 15, anonymous: false },
  { zone: 'floor-3', hazard: 'slip_trip', text: 'Oil on the floor near the stairs on level 3', daysAgo: 4, hour: 11, anonymous: false },
  { zone: 'warehouse', hazard: 'electrical', text: 'Bare cable hanging from the panel in the warehouse, sparks yesterday', daysAgo: 0, hour: 7, anonymous: true },
  { zone: 'parking', hazard: null, text: 'Canteen is too crowded at lunch', daysAgo: 2, hour: 12, anonymous: true },
];

/** Local time on a past day in the site's time zone (approximate DST-safe offset). */
function localTimeAgo(now: Date, timeZone: string, daysAgo: number, hour: number): Date {
  const offsetMin = (() => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(now);
    const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(parts.find((p) => p.type === 'timeZoneName')?.value ?? '');
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  })();
  const local = new Date(now.getTime() + offsetMin * 60_000);
  local.setUTCDate(local.getUTCDate() - daysAgo);
  local.setUTCHours(hour, 0, 0, 0);
  return new Date(local.getTime() - offsetMin * 60_000);
}

/**
 * When each demo report happened. The whole week moves back a day as one block when a report's hour
 * hasn't come yet today, so nothing is in the future and the gaps between reports never change:
 * every report keeps its shift, and the risk scores are the same whatever time the demo is loaded.
 */
export function demoTimes(now: Date, timeZone: string, reports: readonly { daysAgo: number; hour: number }[]): string[] {
  for (let back = 0; ; back++) {
    const times = reports.map((d) => localTimeAgo(now, timeZone, d.daysAgo + back, d.hour));
    if (times.every((t) => t <= now)) return times.map((t) => t.toISOString());
  }
}

export interface DemoDeps {
  repo: Repo;
  jira: IntakeJiraPort;
  enqueue(issueId: string, siteId: string, delaySeconds?: number): Promise<void>;
  now: () => Date;
  /** Creates the demo's past and open fix work, so Teamwork Graph has context to show. */
  context?: DemoContextPort;
  /** The admin loading the demo: the demo fix work is assigned to them. */
  assigneeAccountId?: string;
}

export interface DemoContextPort {
  createIssue(input: CreateIssueInput): Promise<{ id: string; key: string }>;
  markDone(issueKey: string): Promise<void>;
  /** Summaries of issues in the project carrying all these labels (finds demo fix work left by an earlier demo). */
  summariesWithLabels?(projectKey: string, labels: string[]): Promise<string[]>;
}

export const DEMO_LABEL = 'near-miss-demo';

/**
 * Fix work that already exists in the demo space. Teamwork Graph reads it back, so the risk
 * stories show related work, a "Fixed here before" warning at Gate 4 (the planks were replaced,
 * and the hazard came back) and the person to involve. Labelled as fix tasks, so the app never
 * treats them as reports.
 */
export const DEMO_CONTEXT_TASKS: Array<{ summary: string; description: string; done: boolean }> = [
  {
    summary: 'Fix: replace the cracked planks on the Gate 4 scaffold steps',
    description: 'Demo data. After an earlier near miss, the cracked planks on the Gate 4 scaffold steps were replaced and the scaffold was re-tagged as safe. Closed as fixed.',
    done: true,
  },
  {
    summary: 'Fix: keep the walkway clear during crane lifts',
    description: 'Demo data. Agree an exclusion zone under every crane lift that crosses the walkway, with a banksman stopping people while the load is moving.',
    done: false,
  },
  {
    summary: 'Fix: make the bare cable at the warehouse panel safe',
    description: 'Demo data. Isolate the warehouse panel, replace the damaged cable and fit the missing cover. Electrician to sign off before it is switched back on.',
    done: false,
  },
];

async function createDemoContext(port: DemoContextPort, projectKey: string, assigneeAccountId: string | undefined): Promise<void> {
  // "Remove demo site" keeps the Jira work (it belongs to the space), so a demo loaded again
  // reuses the fix work that's already there instead of adding another copy of each task.
  const existing = new Set(await port.summariesWithLabels?.(projectKey, [FIX_TASK_LABEL, DEMO_LABEL]).catch(() => []) ?? []);
  await Promise.allSettled(
    DEMO_CONTEXT_TASKS.filter((t) => !existing.has(t.summary)).map(async (t) => {
      const issue = await port.createIssue({
        projectKey,
        issueTypeName: 'Task',
        summary: t.summary,
        descriptionText: t.description,
        labels: [FIX_TASK_LABEL, DEMO_LABEL],
        ...(assigneeAccountId ? { assigneeAccountId } : {}),
      });
      if (t.done) await port.markDone(issue.key);
    }),
  );
}

/**
 * Create the demo site (if needed) and file the demo week as real JSM
 * requests, so every screen and link works exactly like production.
 */
export async function seedDemo(
  deps: DemoDeps,
  target: { projectKey: string; serviceDeskId: string; requestTypeId: string },
): Promise<{ siteId: string; created: number }> {
  let rec = await deps.repo.getSiteByProject(target.projectKey);
  if (rec && !rec.isDemo) throw new ValidationError([`Project ${target.projectKey} already has a real site. Use another project for the demo.`]);
  const isNew = !rec;
  if (!rec) {
    rec = await saveSiteSettings(deps.repo, { ...DEMO_SITE, ...target }, { isDemo: true });
  }
  const site = rec.site;
  try {
    return await fileDemoReports(deps, target, site);
  } catch (err) {
    // Nothing was filed (for example the request type needs fields a report can't fill):
    // remove the empty demo site so the admin is back on the first screen, not stuck.
    const filed = (await deps.repo.listReports(site.id, '1970-01-01T00:00:00.000Z', 1)).length;
    if (isNew && filed === 0) await deps.repo.deleteSiteData(site.id).catch(() => undefined);
    throw err;
  }
}

async function fileDemoReports(
  deps: DemoDeps,
  target: { projectKey: string; serviceDeskId: string; requestTypeId: string },
  site: SiteRecord['site'],
): Promise<{ siteId: string; created: number }> {
  const now = deps.now();
  // File them oldest first so risk stories build up in the order they happened.
  const ordered = [...DEMO_REPORTS].sort((a, b) => b.daysAgo - a.daysAgo || a.hour - b.hour);
  // A retry (e.g. after a timeout) only files what is still missing, so nothing is duplicated.
  const already = new Set((await deps.repo.listReports(site.id, '1970-01-01T00:00:00.000Z', 200)).map((r) => r.originalText));
  // The demo's existing fix work is created once, on the first run, alongside the reports.
  // It's best effort: the demo works without it, the context card is just emptier.
  const context = already.size === 0 && deps.context ? createDemoContext(deps.context, target.projectKey, deps.assigneeAccountId).catch(() => undefined) : null;
  // Filed in parallel: a new service space can take several seconds per request, and the
  // whole demo has to finish well inside the resolver time limit.
  const times = demoTimes(now, site.timeZone, ordered);
  const results = await Promise.allSettled(
    ordered.map(async (d, i) => {
      if (already.has(d.text)) return false;
      const zone = site.zones.find((z) => z.id === d.zone) ?? null;
      const trackingCode = newTrackingCode();
      const issue = await deps.jira.createRequest({
        serviceDeskId: target.serviceDeskId,
        requestTypeId: target.requestTypeId,
        summary: `[Demo] ${d.text.slice(0, 80)}`,
        description: `${d.text}

Demo report. Tracking code: ${trackingCode}`,
      });
      const observedAt = times[i]!;
      const intake: IntakeProperty = { siteId: site.id, zoneId: zone?.id ?? null, hazardHint: d.hazard, trackingCode, channel: 'qr' };
      await deps.jira.setIntakeProperty(issue.key, intake);
      // The database record is what the pipeline trusts (same as a real QR report).
      await deps.repo.saveReport({
        report: {
          id: issue.id,
          siteId: site.id,
          zoneId: zone?.id ?? null,
          createdAt: observedAt,
          reporterRef: `qr:demo-worker-${i}`,
          anonymous: d.anonymous,
          hasPhoto: false,
          analysis: fallbackAnalysis({ text: d.text, hazardHint: d.hazard, zoneName: zone?.name ?? null, hasPhoto: false }),
        },
        issueKey: issue.key,
        channel: 'qr',
        trackingCode,
        originalText: d.text,
        hazardHint: d.hazard,
        analysisSource: null,
        status: 'pending',
        clusterId: null,
      });
      // Spaced out so the stories build up in the order the reports happened.
      await deps.enqueue(issue.id, site.id, i * 6);
      return true;
    }),
  );
  await context;
  const created = results.filter((r) => r.status === 'fulfilled' && r.value).length;
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
  return { siteId: site.id, created };
}
