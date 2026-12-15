/** View models returned by the resolvers. Mirrors src/backend/views.ts. */

export type RiskLevel = 'watch' | 'rising' | 'high';
export type ClusterStatus = 'open' | 'fixing' | 'resolved' | 'dismissed';

export interface RiskFactor {
  code: string;
  label: string;
  points: number;
}

export interface RiskCard {
  id: string;
  title: string;
  zoneId: string | null;
  zoneName: string;
  category: string;
  object: string;
  level: RiskLevel;
  levelLabel: string;
  score: number;
  status: ClusterStatus;
  reportCount: number;
  reporterCount: number;
  shiftCount: number;
  languages: string[];
  firstSeen: string;
  lastSeen: string;
  recurred: boolean;
  fixIssueKey: string | null;
  recommendation: string;
  factors: RiskFactor[];
}

export interface RadarView {
  site: { id: string; name: string; isDemo: boolean; zones: Array<{ id: string; name: string }> };
  kpis: { openHigh: number; openRising: number; openWatch: number; reports7d: number; fixed30d: number; medianHoursToFix: number | null };
  zones: Array<{ id: string; name: string; plan: { x: number; y: number } | null; level: RiskLevel | null; openRisks: number; reports7d: number }>;
  risks: RiskCard[];
  recentlyFixed: Array<RiskCard & { closedAt: string }>;
  /** Reports still being read by the AI. */
  analysing: number;
  generatedAt: string;
}

export interface StoryReport {
  id: string;
  issueKey: string;
  createdAt: string;
  shift: string;
  zoneName: string;
  summary: string;
  originalText: string;
  language: string;
  anonymous: boolean;
  hasPhoto: boolean;
  severity: number;
  category: string;
  object: string;
  channel: 'qr' | 'portal';
  aiReviewed: boolean;
}

export interface IssuePhoto {
  issueKey: string;
  filename: string;
  created: string;
  dataUrl: string;
}
export interface FixPhotos {
  before: IssuePhoto | null;
  after: IssuePhoto | null;
}

export interface RiskStoryView {
  risk: RiskCard;
  siteName: string;
  dismissReason: string | null;
  closedAt: string | null;
  reports: StoryReport[];
  timeline: Array<{ kind: string; actor: string; at: string; text: string }>;
}

export interface BriefingView {
  siteName: string;
  date: string;
  watchOutFor: Array<{ title: string; zoneName: string; level: RiskLevel; action: string; status: ClusterStatus }>;
  recentlyFixed: Array<{ title: string; zoneName: string; closedAt: string }>;
}

export interface SiteSummary {
  id: string;
  name: string;
  projectKey: string;
  isDemo: boolean;
  configured: boolean;
}

export interface Bootstrap {
  sites: SiteSummary[];
  isAdmin: boolean;
  /** False when the site has no Jira Service Management yet. */
  jsmAvailable?: boolean;
}

export interface Zone {
  id?: string;
  name: string;
  aliases: string[];
  plan?: { x: number; y: number } | null;
}
export interface Shift {
  id?: string;
  name: string;
  startHour: number;
}

export interface SiteSettings {
  site: { id: string; name: string; timeZone: string; zones: Required<Zone>[]; shifts: Required<Shift>[] };
  projectKey: string;
  serviceDeskId: string | null;
  requestTypeId: string | null;
  isDemo: boolean;
}

export interface ServiceDesk {
  id: string;
  projectKey: string;
  projectName: string;
}
export interface RequestType {
  id: string;
  name: string;
}
export interface QrLinks {
  site: string;
  zones: Array<{ zoneId: string; name: string; url: string }>;
}

export interface SetupCheckView {
  siteId: string;
  checkedAt: string;
  problems: number;
  items: Array<{ id: string; status: 'ok' | 'warn' | 'error' | 'info'; title: string; detail: string; fixPath?: string; fixLabel?: string }>;
}

/** Context for a risk from Atlassian Teamwork Graph. Mirrors src/backend/context/riskContext.ts. */
export interface ContextItem {
  key: string;
  title: string;
  status: string;
  done: boolean;
  assignee: string | null;
  spaceKey: string;
  via: string | null;
  samePlace: boolean;
  isFixTask: boolean;
}
export interface RiskContextView {
  status: 'ok' | 'unavailable';
  message: string | null;
  searched: string[];
  related: ContextItem[];
  fixedBefore: ContextItem | null;
  procedures: Array<{ title: string; path: string | null; owner: string | null }>;
  proceduresLinked: boolean;
  people: Array<{ accountId: string; name: string; reason: string }>;
  teams: Array<{ name: string; path: string | null }>;
}
export interface ProceduresPage {
  pageId: string;
  title: string;
}
