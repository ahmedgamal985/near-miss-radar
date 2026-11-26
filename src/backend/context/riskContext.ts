/**
 * Context for a risk from Atlassian Teamwork Graph: related work in the site's
 * Jira space and in the spaces of teams linked to it, the safety procedure to
 * follow (Confluence pages linked from the site's procedures page), and the
 * people to involve. Everything is read as the current user, so it only ever
 * shows what that person can already see.
 *
 * The fetch goes through a small port (tested with a fake); the matching is pure.
 */
import { relatedObjects } from '../../core/linking';
import { resolveZone } from '../../core/site';
import { normalizeForMatching } from '../../core/text';
import type { HazardCategory, HazardObject, RiskCluster, Site } from '../../core/types';
import { objectsMentioned } from '../ai/analysis';

export interface GraphUser {
  accountId: string;
  name: string;
}
export interface GraphWorkItem {
  issueId: string | null;
  key: string;
  summary: string;
  description: string;
  /** Work type name, e.g. "Task". */
  type: string;
  status: string;
  done: boolean;
  assignee: GraphUser | null;
}
export interface GraphPage {
  title: string;
  url: string | null;
  owner: GraphUser | null;
}
export interface GraphSpace {
  ari: string;
  key: string;
  name: string;
}
export interface GraphTeam {
  ari: string;
  name: string;
  url: string | null;
  members: GraphUser[];
  jiraSpaces: GraphSpace[];
}
/** Raw Teamwork Graph data for one site, before any matching. */
export interface GraphSnapshot {
  siteSpaceKey: string;
  siteItems: GraphWorkItem[];
  teams: GraphTeam[];
  /** Work items in Jira spaces linked from those teams (not the site's own space). */
  teamSpaces: Array<{ space: GraphSpace; team: string; items: GraphWorkItem[] }>;
  /** Pages linked from the site's procedures page; null when no page is set. */
  procedures: GraphPage[] | null;
}

export interface GraphResponse<T> {
  data?: T | null;
  errors?: Array<{ message?: string }>;
}
export interface TwgPort {
  /** One GraphQL request to the Teamwork Graph API, as the current user. */
  query<T>(operationName: string, query: string, variables: Record<string, unknown>): Promise<GraphResponse<T>>;
  /** ARI of a Jira space (project), or null if it can't be found. */
  projectAri(projectKey: string): Promise<string | null>;
  /** ARI of a Confluence page. */
  pageAri(pageId: string): string;
}

export class GraphUnavailableError extends Error {
  override name = 'GraphUnavailableError';
}

const MAX_TEAMS = 3;
const MAX_TEAM_SPACES = 3;
const MAX_MEMBERS = 8;

// ---- GraphQL (curated queries only: stable, no registration) ----

const USER = '... on AtlassianUser { accountId name }';
const ITEM = `... on JiraWorkItem { issueId key summary description issueType { name } status { name statusCategory { key } } assignee { ${USER} } }`;

const SITE_QUERY = `query nearmiss_siteContext($space: ID!, $page: ID!, $withPage: Boolean!) {
  items: jiraSpaceWorkItems(spaceAri: $space, first: 25) { edges { node { ${ITEM} } } }
  teams: atlassianTeamsBySpace(spaceAri: $space, first: ${MAX_TEAMS}) { edges { node { ... on AtlassianTeam { id displayName profileUrl } } } }
  pages: confluencePageLinkedConfluencePages(id: $page, first: 25) @include(if: $withPage) {
    edges { node { ... on ConfluencePage { title webUrl owner { ${USER} } } } }
  }
}`;

function teamQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$t${i}: ID!`).join(', ');
  const fields = Array.from(
    { length: count },
    (_, i) => `m${i}: atlassianTeamMembers(teamAri: $t${i}, first: ${MAX_MEMBERS}) { edges { node { ${USER} } } }
  s${i}: spacesByAtlassianTeam(teamAri: $t${i}, first: 10) { edges { node { __typename ... on JiraSpace { id key name } } } }`,
  ).join('\n  ');
  return `query nearmiss_teamContext(${vars}) {\n  ${fields}\n}`;
}

function spacesQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$w${i}: ID!`).join(', ');
  const fields = Array.from({ length: count }, (_, i) => `w${i}: jiraSpaceWorkItems(spaceAri: $w${i}, first: 25) { edges { node { ${ITEM} } } }`).join('\n  ');
  return `query nearmiss_teamSpaceWork(${vars}) {\n  ${fields}\n}`;
}

type Edges<N> = { edges?: Array<{ node?: N | null } | null> | null } | null | undefined;
const nodes = <N>(c: Edges<N>): N[] => (c?.edges ?? []).map((e) => e?.node).filter((n): n is N => !!n);

interface RawUser {
  accountId?: string | null;
  name?: string | null;
}
interface RawItem {
  issueId?: string | null;
  key?: string | null;
  summary?: string | null;
  description?: string | null;
  issueType?: { name?: string | null } | null;
  status?: { name?: string | null; statusCategory?: { key?: string | null } | null } | null;
  assignee?: RawUser | null;
}
const user = (u: RawUser | null | undefined): GraphUser | null => (u?.accountId ? { accountId: u.accountId, name: u.name || 'Unknown user' } : null);
const item = (n: RawItem): GraphWorkItem | null =>
  n.key
    ? {
        issueId: n.issueId ?? null,
        key: n.key,
        summary: n.summary ?? '',
        description: (n.description ?? '').slice(0, 2000),
        type: n.issueType?.name ?? '',
        status: n.status?.name ?? '',
        done: n.status?.statusCategory?.key === 'done',
        assignee: user(n.assignee),
      }
    : null;

function check<T>(res: GraphResponse<T>, what: string): T {
  if (res.data) return res.data;
  const msg = res.errors?.map((e) => e.message).filter(Boolean).join('; ') || 'no data';
  throw new GraphUnavailableError(`${what}: ${msg.slice(0, 300)}`);
}

/** Reads everything the context needs in three requests at most. */
export async function fetchGraphSnapshot(port: TwgPort, projectKey: string, proceduresPageId: string | null): Promise<GraphSnapshot> {
  const spaceAri = await port.projectAri(projectKey);
  if (!spaceAri) throw new GraphUnavailableError(`Space ${projectKey} not found`);
  type SiteData = { items?: Edges<RawItem>; teams?: Edges<{ id?: string; displayName?: string; profileUrl?: string }>; pages?: Edges<{ title?: string; webUrl?: string; owner?: RawUser }> };
  const site = check(
    await port.query<SiteData>('nearmiss_siteContext', SITE_QUERY, {
      space: spaceAri,
      page: proceduresPageId ? port.pageAri(proceduresPageId) : spaceAri,
      withPage: !!proceduresPageId,
    }),
    'Site context',
  );

  const teams: GraphTeam[] = nodes(site.teams)
    .filter((t) => t.id)
    .slice(0, MAX_TEAMS)
    .map((t) => ({ ari: t.id!, name: t.displayName || 'Team', url: t.profileUrl ?? null, members: [], jiraSpaces: [] }));

  const teamSpaces: GraphSnapshot['teamSpaces'] = [];
  if (teams.length) {
    const vars = Object.fromEntries(teams.map((t, i) => [`t${i}`, t.ari]));
    const res = await port.query<Record<string, Edges<RawUser & { __typename?: string; id?: string; key?: string; name?: string }>>>(
      'nearmiss_teamContext',
      teamQuery(teams.length),
      vars,
    );
    const data = res.data ?? {};
    const seen = new Set([spaceAri]);
    teams.forEach((t, i) => {
      t.members = nodes(data[`m${i}`]).map(user).filter((u): u is GraphUser => !!u);
      t.jiraSpaces = nodes(data[`s${i}`])
        .filter((s) => s.__typename === 'JiraSpace' && s.id && s.key)
        .map((s) => ({ ari: s.id!, key: s.key!, name: s.name || s.key! }));
      for (const s of t.jiraSpaces) {
        if (seen.has(s.ari) || teamSpaces.length >= MAX_TEAM_SPACES) continue;
        seen.add(s.ari);
        teamSpaces.push({ space: s, team: t.name, items: [] });
      }
    });
    if (teamSpaces.length) {
      const res2 = await port.query<Record<string, Edges<RawItem>>>(
        'nearmiss_teamSpaceWork',
        spacesQuery(teamSpaces.length),
        Object.fromEntries(teamSpaces.map((s, i) => [`w${i}`, s.space.ari])),
      );
      teamSpaces.forEach((s, i) => {
        s.items = nodes(res2.data?.[`w${i}`]).map(item).filter((x): x is GraphWorkItem => !!x);
      });
    }
  }

  return {
    siteSpaceKey: projectKey,
    siteItems: nodes(site.items).map(item).filter((x): x is GraphWorkItem => !!x),
    teams,
    teamSpaces,
    procedures: proceduresPageId
      ? nodes(site.pages)
          .filter((p) => p.title)
          .map((p) => ({ title: p.title!, url: p.webUrl ?? null, owner: user(p.owner) }))
      : null,
  };
}

// ---- Matching (pure) ----

export interface ContextItem {
  key: string;
  title: string;
  status: string;
  done: boolean;
  assignee: string | null;
  spaceKey: string;
  /** Team whose space it came from, when not the site's own space. */
  via: string | null;
  samePlace: boolean;
  isFixTask: boolean;
}
export interface ContextPerson {
  accountId: string;
  name: string;
  reason: string;
}
export interface RiskContextView {
  status: 'ok' | 'unavailable';
  message: string | null;
  /** Where the graph was searched, for the "searched in" line. */
  searched: string[];
  related: ContextItem[];
  /** A finished fix for the same hazard at the same place: it came back. */
  fixedBefore: ContextItem | null;
  procedures: Array<{ title: string; path: string | null; owner: string | null }>;
  proceduresLinked: boolean;
  people: ContextPerson[];
  teams: Array<{ name: string; path: string | null }>;
}

/** What the app already knows about work items it created itself. */
export interface KnownItems {
  /** Issue ids of near-miss reports, mapped to the risk they belong to (null if none yet). */
  reportClusters: Map<string, string | null>;
  /** Fix task keys of other risks, with where and what they fixed. */
  fixTasks: Map<string, Pick<RiskCluster, 'id' | 'zoneId' | 'object' | 'category'>>;
}

/** Words that name a procedure for each kind of hazard (page titles are usually English). */
const PROCEDURE_WORDS: Record<HazardCategory, string[]> = {
  fall: ['height', 'heights', 'fall', 'falls', 'fall protection'],
  struck_by: ['lifting', 'lift', 'rigging', 'struck'],
  electrical: ['electrical', 'electricity', 'lockout', 'loto', 'isolation'],
  caught_in: ['machine guarding', 'guarding', 'lockout', 'loto'],
  slip_trip: ['housekeeping', 'slip', 'slips', 'trip', 'trips', 'spill'],
  collapse: ['excavation', 'trench', 'formwork', 'collapse'],
  fire_explosion: ['fire', 'hot work', 'gas'],
  chemical: ['chemical', 'chemicals', 'hazardous substances', 'coshh'],
  vehicle: ['traffic', 'vehicle', 'vehicles', 'plant', 'forklift'],
  other: [],
};

function hasPhrase(text: string, phrase: string): boolean {
  return ` ${normalizeForMatching(text)} `.includes(` ${normalizeForMatching(phrase)} `);
}

function hazardMatch(text: string, object: HazardObject, category: HazardCategory): boolean {
  const mentioned = objectsMentioned(text);
  if (object !== 'other' && mentioned.some((o) => relatedObjects(o, object))) return true;
  return object === 'other' && PROCEDURE_WORDS[category].some((w) => hasPhrase(text, w));
}

/** A same-host Atlassian URL as a path the app can open; anything else is dropped. */
export function toPath(url: string | null, siteHost?: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, 'https://placeholder.invalid');
    if (u.protocol !== 'https:') return null;
    if (u.hostname !== 'placeholder.invalid' && !u.hostname.endsWith('.atlassian.net') && u.hostname !== siteHost) return null;
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

export function buildRiskContext(
  snap: GraphSnapshot,
  site: Site,
  cluster: Pick<RiskCluster, 'id' | 'zoneId' | 'object' | 'category' | 'fixIssueKey'>,
  ownKeys: ReadonlySet<string>,
  known: KnownItems,
): RiskContextView {
  const related: ContextItem[] = [];
  // Work types used by near-miss reports in the site's space (learned from reports the app knows).
  const reportTypes = new Set(snap.siteItems.filter((i) => i.issueId && known.reportClusters.has(i.issueId) && i.type).map((i) => i.type));
  const consider = (it: GraphWorkItem, spaceKey: string, via: string | null) => {
    if (ownKeys.has(it.key) || it.key === cluster.fixIssueKey) return;
    // Other near-miss reports already belong to their own risk story: not context.
    if (it.issueId && known.reportClusters.has(it.issueId)) return;
    if (/^\[demo\]/i.test(it.summary)) return;
    const fix = known.fixTasks.get(it.key);
    // In the site's own space, requests are near-miss reports (old, removed or not yet analysed): only fix work counts.
    if (via === null && !fix && !/^fix\b/i.test(it.summary) && (reportTypes.size === 0 || reportTypes.has(it.type))) return;
    let samePlace: boolean;
    let match: boolean;
    if (fix) {
      if (fix.id === cluster.id) return;
      samePlace = !!cluster.zoneId && fix.zoneId === cluster.zoneId;
      match = relatedObjects(fix.object, cluster.object) || (fix.category === cluster.category && cluster.object === 'other');
    } else {
      const text = `${it.summary}\n${it.description}`;
      samePlace = !!cluster.zoneId && resolveZone(site, text)?.id === cluster.zoneId;
      match = hazardMatch(text, cluster.object, cluster.category);
    }
    if (!match) return;
    related.push({
      key: it.key,
      title: it.summary || it.key,
      status: it.status,
      done: it.done,
      assignee: it.assignee?.name ?? null,
      spaceKey,
      via,
      samePlace,
      isFixTask: !!fix || /^fix\b/i.test(it.summary),
    });
  };
  for (const it of snap.siteItems) consider(it, snap.siteSpaceKey, null);
  for (const s of snap.teamSpaces) for (const it of s.items) consider(it, s.space.key, s.team);

  // Same place first, then open work, then the rest.
  related.sort((a, b) => Number(b.samePlace) - Number(a.samePlace) || Number(a.done) - Number(b.done));
  const shown = related.slice(0, 6);
  const fixedBefore = related.find((r) => r.samePlace && r.done && r.isFixTask) ?? null;

  const procedures = (snap.procedures ?? [])
    .map((p) => {
      const words = PROCEDURE_WORDS[cluster.category];
      const score =
        (cluster.object !== 'other' && objectsMentioned(p.title).some((o) => relatedObjects(o, cluster.object)) ? 2 : 0) +
        (words.some((w) => hasPhrase(p.title, w)) ? 1 : 0);
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ p }) => ({ title: p.title, path: toPath(p.url), owner: p.owner?.name ?? null }));

  // People: who fixed it before, who works on related items, who owns the procedure, the linked teams.
  const people: ContextPerson[] = [];
  const add = (u: GraphUser | null, reason: string) => {
    if (!u || people.some((p) => p.accountId === u.accountId) || people.length >= 6) return;
    people.push({ accountId: u.accountId, name: u.name, reason });
  };
  const allItems = [...snap.siteItems, ...snap.teamSpaces.flatMap((s) => s.items)];
  const assigneeOf = (key: string) => allItems.find((i) => i.key === key)?.assignee ?? null;
  if (fixedBefore) add(assigneeOf(fixedBefore.key), `Fixed ${fixedBefore.key} at this place before`);
  for (const r of shown) add(assigneeOf(r.key), `${r.done ? 'Did' : 'Works on'} ${r.key}`);
  for (const p of snap.procedures ?? []) {
    if (procedures.some((x) => x.title === p.title)) add(p.owner, `Owns "${p.title}"`);
  }
  for (const t of snap.teams) for (const m of t.members) add(m, `${t.name} team`);

  const searched = [snap.siteSpaceKey, ...snap.teamSpaces.map((s) => `${s.space.key} (${s.team})`)];
  return {
    status: 'ok',
    message: null,
    searched,
    related: shown,
    fixedBefore,
    procedures,
    proceduresLinked: snap.procedures !== null,
    people,
    teams: snap.teams.map((t) => ({ name: t.name, path: toPath(t.url) })),
  };
}

export function unavailableContext(message: string): RiskContextView {
  return { status: 'unavailable', message, searched: [], related: [], fixedBefore: null, procedures: [], proceduresLinked: false, people: [], teams: [] };
}

/** Plain-text version for the Rovo agent and MCP tools. */
export function contextText(title: string, v: RiskContextView): string {
  if (v.status !== 'ok') return `Context for ${title}: ${v.message ?? 'Teamwork Graph is not available.'}`;
  const lines = [`Context from Atlassian Teamwork Graph for: ${title}`, `Searched: ${v.searched.join(', ')}.`];
  if (v.fixedBefore) lines.push(`Warning: this hazard was fixed here before (${v.fixedBefore.key}, ${v.fixedBefore.status}) and it came back.`);
  lines.push(v.related.length ? 'Related work:' : 'Related work: none found.');
  for (const r of v.related) {
    lines.push(`- ${r.key} [${r.status}${r.assignee ? `, ${r.assignee}` : ''}]${r.via ? ` in ${r.spaceKey} (${r.via} team)` : ''}${r.samePlace ? ', same place' : ''}: ${r.title.slice(0, 160)}`);
  }
  if (v.procedures.length) {
    lines.push('Procedure to follow:');
    for (const p of v.procedures) lines.push(`- ${p.title}${p.owner ? ` (owner: ${p.owner})` : ''}`);
  } else {
    lines.push(v.proceduresLinked ? 'Procedure: no matching page linked from the procedures page.' : 'Procedure: no procedures page is set for this site.');
  }
  if (v.people.length) {
    lines.push('People to involve:');
    for (const p of v.people) lines.push(`- ${p.name}: ${p.reason}`);
  }
  return lines.join('\n');
}
