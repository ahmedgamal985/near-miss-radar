import { z } from 'zod';

/**
 * Hazard categories. The first four are OSHA's construction "Focus Four"
 * (falls, struck-by, electrocution, caught-in/between); the rest cover the
 * other common causes safety teams track on construction and factory sites.
 */
export const HAZARD_CATEGORIES = [
  'fall',
  'struck_by',
  'electrical',
  'caught_in',
  'slip_trip',
  'collapse',
  'fire_explosion',
  'chemical',
  'vehicle',
  'other',
] as const;
export type HazardCategory = (typeof HAZARD_CATEGORIES)[number];

/** Canonical equipment / place objects the AI must map each report onto. */
export const HAZARD_OBJECTS = [
  'scaffold',
  'ladder',
  'guardrail',
  'harness',
  'roof_edge',
  'floor_opening',
  'stairs',
  'floor_surface',
  'formwork',
  'trench',
  'crane',
  'suspended_load',
  'forklift',
  'vehicle',
  'excavator',
  'electrical_panel',
  'cable',
  'power_tool',
  'machine',
  'conveyor',
  'gas_cylinder',
  'chemical_container',
  'lighting',
  'fire_equipment',
  'emergency_exit',
  'other',
] as const;
export type HazardObject = (typeof HAZARD_OBJECTS)[number];

/**
 * Potential severity: how bad it would be if the near miss had become an
 * accident. 1 first aid, 2 medical treatment, 3 lost-time injury,
 * 4 permanent disability, 5 potential fatality.
 */
export const SeveritySchema = z.number().int().min(1).max(5);
export type Severity = z.infer<typeof SeveritySchema>;

/** What the AI must return for each report. Validated before use. */
export const HazardAnalysisSchema = z.object({
  isHazard: z.boolean(),
  category: z.enum(HAZARD_CATEGORIES),
  object: z.enum(HAZARD_OBJECTS),
  objectDetail: z.string().trim().max(80),
  locationMention: z.string().trim().max(80),
  severity: SeveritySchema,
  summary: z.string().trim().min(1).max(240),
  detectedLanguage: z.string().trim().min(2).max(35),
  confidence: z.number().min(0).max(1),
});
export type HazardAnalysis = z.infer<typeof HazardAnalysisSchema>;

export interface Zone {
  id: string;
  name: string;
  /** Other ways workers refer to this place, in any language. */
  aliases: string[];
  /** Where the zone is on the site plan image, in percent of its width and height. */
  plan?: { x: number; y: number } | null;
}

export interface ShiftDefinition {
  id: string;
  name: string;
  /** Local start hour, 0-23. A shift runs until the next shift's start. */
  startHour: number;
}

export interface Site {
  id: string;
  name: string;
  /** IANA time zone, used to work out which shift a report came from. */
  timeZone: string;
  zones: Zone[];
  shifts: ShiftDefinition[];
}

export interface Report {
  /** Jira issue key or id of the request. */
  id: string;
  siteId: string;
  /** Zone picked by the worker, or resolved from the text. */
  zoneId: string | null;
  createdAt: string; // ISO 8601
  /**
   * Stable reference to the reporter: Atlassian account id, or the tracking
   * code for anonymous reports. Never a name.
   */
  reporterRef: string;
  anonymous: boolean;
  hasPhoto: boolean;
  analysis: HazardAnalysis;
}

export const RISK_LEVELS = ['watch', 'rising', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const CLUSTER_STATUSES = ['open', 'fixing', 'resolved', 'dismissed'] as const;
export type ClusterStatus = (typeof CLUSTER_STATUSES)[number];

export interface RiskFactor {
  code:
    | 'severity'
    | 'independent_reporters'
    | 'multiple_shifts'
    | 'getting_worse'
    | 'accelerating'
    | 'photo_evidence'
    | 'critical_single_report'
    | 'recurred';
  label: string;
  points: number;
}

export interface RiskAssessment {
  score: number; // 0-100, rounded
  level: RiskLevel;
  factors: RiskFactor[];
}

export interface RiskCluster {
  id: string;
  siteId: string;
  zoneId: string | null;
  category: HazardCategory;
  object: HazardObject;
  reportIds: string[];
  status: ClusterStatus;
  firstSeen: string;
  lastSeen: string;
  /** Set when a fix task exists in Jira. */
  fixIssueKey: string | null;
  /** When the cluster was resolved or dismissed. */
  closedAt: string | null;
  dismissReason: string | null;
  /** True when new reports arrived after the cluster was resolved. */
  recurred: boolean;
  /**
   * Reports before this time are kept for history but no longer scored
   * (set when a fixed hazard comes back).
   */
  scoringSince: string | null;
  risk: RiskAssessment;
}
