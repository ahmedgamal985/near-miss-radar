import type { HazardCategory, HazardObject, RiskCluster, RiskLevel, Site } from './types';

export const CATEGORY_LABEL: Record<HazardCategory, string> = {
  fall: 'Fall from height',
  struck_by: 'Struck by object',
  electrical: 'Electrical',
  caught_in: 'Caught in or between',
  slip_trip: 'Slip or trip',
  collapse: 'Collapse',
  fire_explosion: 'Fire or explosion',
  chemical: 'Chemical exposure',
  vehicle: 'Vehicle or mobile plant',
  other: 'Other hazard',
};

export function objectLabel(object: HazardObject): string {
  const s = object.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Immediate control for the hazard, written for a site safety lead. */
const BY_OBJECT: Partial<Record<HazardObject, string>> = {
  scaffold: 'Tag the scaffold out of use and keep people off it until a competent person inspects it.',
  ladder: 'Remove the ladder from use and replace it with a sound one.',
  guardrail: 'Barricade the edge and restore the guardrail before work resumes nearby.',
  harness: 'Withdraw the harness from use and inspect all fall-arrest equipment in the area.',
  roof_edge: 'Stop work at the edge until edge protection is in place.',
  floor_opening: 'Cover and mark the opening with a secured, load-rated cover.',
  trench: 'Keep people out of the trench until shoring or battering is checked.',
  crane: 'Stop lifting with this crane until the lift plan and equipment are checked.',
  suspended_load: 'Stop lifts over people and set up an exclusion zone under the load path.',
  forklift: 'Separate pedestrians from forklift routes and brief drivers.',
  vehicle: 'Set up a traffic plan with a banksman and pedestrian walkways.',
  excavator: 'Set up an exclusion zone around the excavator swing radius.',
  electrical_panel: 'Isolate and lock out the panel, then call a qualified electrician.',
  cable: 'Isolate the circuit and protect or remove the damaged cable.',
  power_tool: 'Take the tool out of service and tag it for repair.',
  machine: 'Lock out the machine and check its guarding before restarting.',
  conveyor: 'Lock out the conveyor and check guarding and emergency stops.',
  gas_cylinder: 'Secure the cylinders upright, check for leaks, and remove ignition sources.',
  chemical_container: 'Contain the chemical, check the safety data sheet, and provide PPE.',
  floor_surface: 'Clean up the spill and put out warning signs until the floor is dry.',
  stairs: 'Close the stairway until it is repaired and lit.',
  lighting: 'Restore lighting or provide temporary lighting before work continues.',
  fire_equipment: 'Replace or service the fire equipment today.',
  emergency_exit: 'Clear the emergency route and make sure the exit opens.',
};

const BY_CATEGORY: Record<HazardCategory, string> = {
  fall: 'Stop work at height in this area until it is inspected.',
  struck_by: 'Set up an exclusion zone and secure loose materials.',
  electrical: 'Isolate the power and call a qualified electrician.',
  caught_in: 'Lock out the equipment and check its guarding.',
  slip_trip: 'Clear the walkway and mark the hazard.',
  collapse: 'Keep people out of the area until a structural check is done.',
  fire_explosion: 'Remove ignition sources and check fire equipment.',
  chemical: 'Contain the substance and provide the right PPE.',
  vehicle: 'Separate people from vehicles in this area.',
  other: 'Inspect the area and decide on a control.',
};

export function recommendedAction(cluster: Pick<RiskCluster, 'object' | 'category'>): string {
  return BY_OBJECT[cluster.object] ?? BY_CATEGORY[cluster.category];
}

export const LEVEL_LABEL: Record<RiskLevel, string> = { watch: 'Watch', rising: 'Rising', high: 'High' };

export function zoneName(site: Site, zoneId: string | null): string {
  return (zoneId && site.zones.find((z) => z.id === zoneId)?.name) || 'Unknown location';
}

/** Short headline used for the risk story and the fix task. */
export function riskTitle(site: Site, cluster: Pick<RiskCluster, 'object' | 'category' | 'zoneId'>): string {
  const what = cluster.object === 'other' ? CATEGORY_LABEL[cluster.category] : `${CATEGORY_LABEL[cluster.category]}: ${objectLabel(cluster.object).toLowerCase()}`;
  return `${what} at ${zoneName(site, cluster.zoneId)}`;
}
