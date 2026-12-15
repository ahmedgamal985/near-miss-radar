import { z } from 'zod';
import { TransitionError } from '../core/clustering';
import { NotFoundError, dismissRisk, reopenRisk, startFixForCluster, syncFixTask } from './actions/riskActions';
import type { Repo, SiteRecord } from './db/repo';
import type { ForgeJira } from './jira/forgeJira';
import { ValidationError, qrLinks, rotateIntakeToken, saveSiteSettings, seedDemo } from './sites';
import { buildBriefing, buildRadar, buildRiskStory } from './views';
import { runSetupCheck } from './setupCheck';
import { ConfluenceUnavailableError, publishWeeklyReport, type ConfluencePort } from './confluenceReport';
import type { Permission } from './platform';
import { QuickSetupError, needsConsent, quickSetup, type QuickSetupPort } from './quickSetup';
import { JiraError } from './jira/forgeJira';
import { parsePageId, riskContextFor, type ProceduresStore } from './context/service';
import { createStarterProcedures } from './context/starterProcedures';
import { unavailableContext, type TwgPort } from './context/riskContext';

export interface ResolverDeps {
  repo: Repo;
  jira: ForgeJira;
  now: () => Date;
  userHas(permissions: Permission[], projectKey?: string): Promise<Record<Permission, boolean>>;
  intakeBaseUrl(): Promise<string>;
  enqueueReport(issueId: string, siteId: string, delaySeconds?: number): Promise<void>;
  log(message: string, data?: Record<string, unknown>): void;
  confluence?: () => Promise<ConfluencePort>;
  quickSetup?: () => Promise<QuickSetupPort>;
  /** Teamwork Graph as the current user. */
  graph?: () => Promise<TwgPort>;
  procedures?: ProceduresStore;
  pageTitle?: (pageId: string) => Promise<string | null>;
  /** The uploaded site plan image per site. */
  sitePlans?: { get(siteId: string): Promise<string | null>; set(siteId: string, image: string | null): Promise<void> };
  /** As the user: the newest photo on an issue (for before and after the fix). */
  issuePhoto?: (issueKey: string) => Promise<{ issueKey: string; filename: string; created: string; dataUrl: string } | null>;
  /** False when the site has no Jira Service Management (reports are JSM requests). */
  jsmAvailable?: () => Promise<boolean>;
  /** As the admin: let the app file requests in a service space (adds it as a customer). */
  allowAppRequests?: (serviceDeskId: string) => Promise<void>;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export class ForbiddenError extends Error {
  override name = 'ForbiddenError';
}

const Id = z.string().min(1).max(64);

/** One message for "doesn't exist" and "not yours": nothing to enumerate. */
export const NO_ACCESS = "That doesn't exist, or you don't have access to it.";

async function siteFor(deps: ResolverDeps, siteId: string): Promise<SiteRecord> {
  const rec = await deps.repo.getSite(siteId);
  if (!rec) throw new NotFoundError(NO_ACCESS);
  return rec;
}
async function requireView(deps: ResolverDeps, rec: SiteRecord) {
  const p = await deps.userHas(['BROWSE_PROJECTS'], rec.projectKey);
  if (!p.BROWSE_PROJECTS) throw new ForbiddenError(NO_ACCESS);
}
/** Agent-level access: needed to read raw report text and to act on risks. */
async function requireAct(deps: ResolverDeps, rec: SiteRecord, extra: Permission[] = []) {
  const wanted: Permission[] = ['BROWSE_PROJECTS', 'EDIT_ISSUES', ...extra];
  const p = await deps.userHas(wanted, rec.projectKey);
  if (!p.BROWSE_PROJECTS) throw new ForbiddenError(NO_ACCESS);
  const missing = wanted.filter((w) => !p[w]);
  if (missing.length) {
    const what = missing.includes('ADMINISTER_PROJECTS')
      ? `Only admins of ${rec.projectKey} can do this for a high risk.`
      : `You need permission to edit and create work items in ${rec.projectKey} to do this.`;
    throw new ForbiddenError(what);
  }
}
async function requireAdmin(deps: ResolverDeps) {
  const p = await deps.userHas(['ADMINISTER']);
  if (!p.ADMINISTER) throw new ForbiddenError('Only Jira admins can change site settings.');
}
/** Load a cluster and its site, checking access before anything else happens. */
async function clusterFor(deps: ResolverDeps, clusterId: string, need: 'act' | 'act-high-admin', extra: Permission[] = []) {
  const c = await deps.repo.getCluster(clusterId);
  if (!c) throw new NotFoundError(NO_ACCESS);
  const rec = await siteFor(deps, c.cluster.siteId);
  const adminForHigh: Permission[] = need === 'act-high-admin' && c.cluster.risk.level === 'high' ? ['ADMINISTER_PROJECTS'] : [];
  await requireAct(deps, rec, [...extra, ...adminForHigh]);
  return c;
}

/** Best effort: the setup check and the demo report a clear error if the app still can't file requests. */
async function allowApp(deps: ResolverDeps, serviceDeskId: string): Promise<void> {
  if (!deps.allowAppRequests) return;
  try {
    await deps.allowAppRequests(serviceDeskId);
  } catch (err) {
    if (needsConsent(err)) throw err;
    deps.log('could not add the app as a customer', { serviceDeskId, error: err instanceof Error ? err.message.slice(0, 200) : String(err) });
  }
}

/** The page compresses plans to fit; this keeps the stored value under the 240 KiB KVS limit. */
export const MAX_PLAN_CHARS = 235_000;

/** Turn any error into a message that's safe to show in the UI. */
export async function guard<T>(deps: Pick<ResolverDeps, 'log'>, name: string, fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    // Forge shows the "Allow access" screen only if this error reaches it.
    if (needsConsent(err)) throw err;
    if (err instanceof ValidationError || err instanceof TransitionError || err instanceof NotFoundError || err instanceof ForbiddenError || err instanceof ConfluenceUnavailableError || err instanceof QuickSetupError) {
      return { ok: false, error: err.message };
    }
    if (err instanceof z.ZodError) {
      const msg = err.issues[0]?.message ?? '';
      return { ok: false, error: /image/i.test(msg) ? msg : 'Some details are missing or invalid.' };
    }
    deps.log('resolver failed', { resolver: name, error: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: 'Something went wrong. Try again in a moment.' };
  }
}

/** Resolver implementations, keyed by name. The Forge entry point registers each one. */
// The risk history records that a person acted, never which account: Jira's own history has that,
// and the app then stores no Atlassian account ids at all.
const PERSON = 'user';

export function resolverHandlers(deps: ResolverDeps, accountId: () => string) {
  return {
    /** Sites the current user can see, and whether they can configure them. */
    async bootstrap() {
      const sites = await deps.repo.listSites();
      const visible: Array<{ id: string; name: string; projectKey: string; isDemo: boolean; configured: boolean }> = [];
      for (const s of sites) {
        const p = await deps.userHas(['BROWSE_PROJECTS'], s.projectKey);
        if (p.BROWSE_PROJECTS) {
          visible.push({ id: s.site.id, name: s.site.name, projectKey: s.projectKey, isDemo: s.isDemo, configured: !!(s.serviceDeskId && s.requestTypeId) });
        }
      }
      const isAdmin = (await deps.userHas(['ADMINISTER'])).ADMINISTER;
      // Only matters before the first site exists: onboarding then explains how to add JSM.
      const jsmAvailable = isAdmin && visible.length === 0 && deps.jsmAvailable ? await deps.jsmAvailable().catch(() => true) : true;
      return { sites: visible, isAdmin, jsmAvailable };
    },

    async radar(payload: unknown) {
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      const rec = await siteFor(deps, siteId);
      await requireView(deps, rec);
      return buildRadar(deps.repo, siteId, deps.now());
    },

    /** The site plan image, if an admin uploaded one. */
    async sitePlan(payload: unknown) {
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await requireView(deps, await siteFor(deps, siteId));
      return { image: deps.sitePlans ? await deps.sitePlans.get(siteId) : null };
    },

    async saveSitePlan(payload: unknown) {
      await requireAdmin(deps);
      const { siteId, image } = z
        .object({
          siteId: Id,
          image: z
            .string()
            .max(MAX_PLAN_CHARS, 'That image is too large. Try a smaller one.')
            .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, 'Use a JPEG, PNG or WebP image.')
            .nullable(),
        })
        .parse(payload);
      await siteFor(deps, siteId);
      if (!deps.sitePlans) throw new ValidationError(["Site plans aren't available here."]);
      await deps.sitePlans.set(siteId, image);
      return true;
    },

    async riskStory(payload: unknown) {
      const { clusterId } = z.object({ clusterId: Id }).parse(payload);
      // Raw report text (which may contain names) is for agents only.
      await clusterFor(deps, clusterId, 'act');
      // Show the true state: the fix task may have been finished in Jira just now.
      await syncFixTask(deps, clusterId).catch(() => undefined);
      const story = await buildRiskStory(deps.repo, clusterId);
      if (!story) throw new NotFoundError(NO_ACCESS);
      return story;
    },

    async startFix(payload: unknown) {
      const { clusterId, assigneeAccountId } = z
        .object({ clusterId: Id, assigneeAccountId: z.string().regex(/^[\w:-]{1,128}$/).optional() })
        .parse(payload);
      await clusterFor(deps, clusterId, 'act', ['CREATE_ISSUES']);
      return startFixForCluster(deps, clusterId, PERSON, assigneeAccountId);
    },

    /** Before and after: the newest report photo next to the photo of the fix (as the current user). */
    async fixPhotos(payload: unknown) {
      const { clusterId } = z.object({ clusterId: Id }).parse(payload);
      const { cluster } = await clusterFor(deps, clusterId, 'act');
      if (!deps.issuePhoto || !cluster.fixIssueKey) return { before: null, after: null };
      const photo = deps.issuePhoto;
      const withPhoto = (await Promise.all(cluster.reportIds.map((id) => deps.repo.getReport(id))))
        .filter((r): r is NonNullable<typeof r> => !!r && r.report.hasPhoto)
        .sort((a, b) => b.report.createdAt.localeCompare(a.report.createdAt))
        .slice(0, 3);
      const [after, ...befores] = await Promise.all([
        photo(cluster.fixIssueKey).catch(() => null),
        ...withPhoto.map((r) => photo(r.issueKey).catch(() => null)),
      ]);
      return { before: befores.find((b) => b) ?? null, after: after ?? null };
    },

    /** Related work, procedure and people for a risk, from Teamwork Graph (as the current user). */
    async riskContext(payload: unknown) {
      const { clusterId } = z.object({ clusterId: Id }).parse(payload);
      await clusterFor(deps, clusterId, 'act');
      if (!deps.graph || !deps.procedures) return unavailableContext("Teamwork Graph isn't available here.");
      const out = await riskContextFor({ repo: deps.repo, graph: deps.graph, procedures: deps.procedures, log: deps.log }, clusterId);
      if (!out) throw new NotFoundError(NO_ACCESS);
      return out.view;
    },

    async dismiss(payload: unknown) {
      const { clusterId, reason } = z.object({ clusterId: Id, reason: z.string().max(500) }).parse(payload);
      // Dismissing a high risk is a big call: project admins only.
      await clusterFor(deps, clusterId, 'act-high-admin');
      await dismissRisk(deps, clusterId, reason, PERSON);
      return true;
    },

    async reopen(payload: unknown) {
      const { clusterId } = z.object({ clusterId: Id }).parse(payload);
      await clusterFor(deps, clusterId, 'act');
      await reopenRisk(deps, clusterId, PERSON);
      return true;
    },

    async briefing(payload: unknown) {
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await requireView(deps, await siteFor(deps, siteId));
      return buildBriefing(deps.repo, siteId, deps.now());
    },

    // ---- Confluence weekly report (people who can act on the site's risks) ----

    async confluenceSpaces(payload: unknown) {
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await requireAct(deps, await siteFor(deps, siteId));
      if (!deps.confluence) throw new ConfluenceUnavailableError("Confluence isn't available here.");
      return (await deps.confluence()).listSpaces();
    },

    async publishReport(payload: unknown) {
      const { siteId, spaceId } = z.object({ siteId: Id, spaceId: z.string().regex(/^\d{1,20}$/) }).parse(payload);
      await requireAct(deps, await siteFor(deps, siteId));
      if (!deps.confluence) throw new ConfluenceUnavailableError("Confluence isn't available here.");
      const page = await publishWeeklyReport(await deps.confluence(), deps.repo, siteId, spaceId, deps.now());
      if (!page) throw new NotFoundError(NO_ACCESS);
      deps.log('weekly report published', { siteId, pageId: page.id });
      return page;
    },

    // ---- Settings (Jira admins only) ----

    async siteSettings(payload: unknown) {
      await requireAdmin(deps);
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      const rec = await siteFor(deps, siteId);
      const { intakeToken: _t, ...rest } = rec;
      return rest;
    },

    async serviceDesks() {
      await requireAdmin(deps);
      return deps.jira.listServiceDesks();
    },

    async requestTypes(payload: unknown) {
      await requireAdmin(deps);
      const { serviceDeskId } = z.object({ serviceDeskId: z.string().max(32) }).parse(payload);
      return deps.jira.listRequestTypes(serviceDeskId);
    },

    async saveSite(payload: unknown) {
      await requireAdmin(deps);
      const input = z.object({ projectKey: z.string() }).passthrough().parse(payload);
      const desks = await deps.jira.listServiceDesks();
      const desk = desks.find((d) => d.id === String((input as { serviceDeskId?: unknown }).serviceDeskId ?? ''));
      if (!desk || desk.projectKey !== input.projectKey) {
        throw new ValidationError(['The service space and project don\'t match. Choose the space again.']);
      }
      const types = await deps.jira.projectIssueTypes(input.projectKey);
      if (!types.includes('Task')) {
        throw new ValidationError([`Project ${input.projectKey} has no "Task" work type, which fix tasks need. Add it in the project settings.`]);
      }
      const rec = await saveSiteSettings(deps.repo, input);
      await allowApp(deps, desk.id);
      return { id: rec.site.id };
    },

    async proceduresPage(payload: unknown) {
      await requireAdmin(deps);
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await siteFor(deps, siteId);
      return (await deps.procedures?.get(siteId)) ?? null;
    },

    /** Link (or clear, with an empty link) the Confluence page that lists the site's safety procedures. */
    async saveProceduresPage(payload: unknown) {
      await requireAdmin(deps);
      const { siteId, link } = z.object({ siteId: Id, link: z.string().max(2000) }).parse(payload);
      await siteFor(deps, siteId);
      if (!deps.procedures) throw new ValidationError(["Procedures can't be linked here."]);
      if (!link.trim()) {
        await deps.procedures.set(siteId, null);
        return null;
      }
      const pageId = parsePageId(link);
      if (!pageId) throw new ValidationError(['Paste the link of a Confluence page, for example https://your-site.atlassian.net/wiki/spaces/SAFE/pages/123456/Procedures.']);
      const title = deps.pageTitle ? await deps.pageTitle(pageId).catch(() => null) : null;
      if (deps.pageTitle && !title) throw new ValidationError(["Couldn't open that page. Check the link, and that the app is installed on Confluence too."]);
      const page = { pageId, title: title ?? `Page ${pageId}` };
      await deps.procedures.set(siteId, page);
      return page;
    },

    /** Creates starter procedure pages in a Confluence space and links them as the site's procedures page. */
    async createStarterProcedures(payload: unknown) {
      await requireAdmin(deps);
      const { siteId, spaceId } = z.object({ siteId: Id, spaceId: z.string().regex(/^\d{1,20}$/) }).parse(payload);
      await siteFor(deps, siteId);
      if (!deps.confluence || !deps.procedures) throw new ConfluenceUnavailableError("Confluence isn't available here.");
      const hub = await createStarterProcedures(await deps.confluence(), spaceId);
      const page = { pageId: hub.pageId, title: hub.title };
      await deps.procedures.set(siteId, page);
      deps.log('starter procedures created', { siteId, pageId: hub.pageId });
      return page;
    },

    async setupCheck(payload: unknown) {
      await requireAdmin(deps);
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      return runSetupCheck(deps.jira, deps.repo, await siteFor(deps, siteId), deps.now());
    },

    async qrCodes(payload: unknown) {
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await requireAdmin(deps);
      return qrLinks(await deps.intakeBaseUrl(), await siteFor(deps, siteId));
    },

    async rotateToken(payload: unknown) {
      await requireAdmin(deps);
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      await rotateIntakeToken(deps.repo, siteId);
      return true;
    },

    async removeDemo(payload: unknown) {
      await requireAdmin(deps);
      const { siteId } = z.object({ siteId: Id }).parse(payload);
      const rec = await siteFor(deps, siteId);
      if (!rec.isDemo) throw new ValidationError(['Only demo sites can be removed here.']);
      await deps.repo.deleteSiteData(siteId);
      return true;
    },

    /** "Set up for me": creates what's missing as the clicking admin, then the UI loads the demo into it. */
    async quickSetup() {
      await requireAdmin(deps);
      if (!deps.quickSetup) throw new QuickSetupError("Automatic setup isn't available here. Choose a service space below.");
      try {
        const result = await quickSetup(await deps.quickSetup());
        deps.log('quick setup done', { projectKey: result.projectKey, created: result.created.length });
        return result;
      } catch (err) {
        if (err instanceof QuickSetupError) {
          deps.log('quick setup stopped', { error: err.message, detail: err.detail ?? null });
          throw err;
        }
        if (err instanceof JiraError) {
          deps.log('quick setup failed', { status: err.status, error: err.message });
          throw new QuickSetupError(err.status === 403 ? 'Only Jira admins can set this up. Ask an admin, or choose an existing service space below.' : `Couldn't finish the setup. ${err.message}`);
        }
        throw err;
      }
    },

    async loadDemo(payload: unknown) {
      await requireAdmin(deps);
      const target = z
        .object({ projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/), serviceDeskId: z.string().max(32), requestTypeId: z.string().max(32) })
        .parse(payload);
      await allowApp(deps, target.serviceDeskId);
      try {
        return await seedDemo(
          { repo: deps.repo, jira: deps.jira, enqueue: deps.enqueueReport, now: deps.now, context: deps.jira, assigneeAccountId: accountId() },
          target,
        );
      } catch (err) {
        if (err instanceof JiraError && err.status === 403) {
          deps.log('demo refused by Jira', { error: err.message });
          throw new ValidationError([
            "Jira won't let Near-Miss Radar file requests in this space. In the space's settings, open Customer permissions and allow requests from anyone with an account, or add \"Near-Miss Radar\" as a customer, then try again.",
          ]);
        }
        if (err instanceof JiraError && err.status === 400) {
          deps.log('demo refused by Jira', { error: err.message });
          throw new ValidationError(["Jira refused the demo reports: this request type needs fields a QR report can't fill. Choose another request type, or use Set up for me."]);
        }
        throw err;
      }
    },
  };
}

export type ResolverName = keyof ReturnType<typeof resolverHandlers>;
