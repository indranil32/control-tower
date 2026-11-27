/**
 * The shipped default ruleset.
 *
 * HONESTY NOTE, carried deliberately into production code: these weights and
 * caps are hand-set starting points. They are NOT calibrated against
 * operational cost, demurrage exposure or regulatory risk. They exist to be
 * argued with and replaced. Every rule therefore carries an accountable owner,
 * and every change is versioned and audited (see db/01_schema.sql,
 * ruleset_version / ruleset_audit).
 *
 * Do not present a score derived from these defaults as a validated KPI.
 */

import type { RuleSet } from './types';

/** Bump on any change to the defaults below; stamped onto every score computed. */
export const DEFAULT_RULESET_VERSION = '2026.11.2';

export const DEFAULT_RULES: RuleSet = {
  pcs: {
    penalties: [
      { id: 'delayRatio', fact: 'delayRatio', label: 'Share of vessel calls delayed', owner: 'Harbour Master', weight: 55, floor: 0, cap: 55, unit: 'ratio' },
      { id: 'missingDocs', fact: 'missingDocs', label: 'Missing trade documents', owner: 'Trade Facilitation', weight: 6, floor: 0, cap: 30, unit: 'count' },
      { id: 'inspectionReq', fact: 'inspectionReq', label: 'Inspections required', owner: 'Customs', weight: 2, floor: 0, cap: 20, unit: 'count' },
    ],
    thresholds: [{ id: 'severeDelayMin', label: 'Severe delay — worst vessel', value: 180, unit: 'min' }],
  },
  harbour: {
    penalties: [
      { id: 'overUtilised', fact: 'overUtilised', label: 'Berths above occupancy limit', owner: 'Harbour Master', weight: 10, floor: 0, cap: 50, unit: 'count' },
      { id: 'anchorageQueue', fact: 'anchorageCount', label: 'Vessels waiting at anchorage', owner: 'Marine Ops', weight: 6, floor: 0, cap: 30, unit: 'count' },
    ],
    thresholds: [
      { id: 'berthOverUtilPct', label: 'Berth over-utilisation limit', value: 90, unit: '%' },
      { id: 'longWaitMin', label: 'Escalate anchorage wait above', value: 180, unit: 'min' },
      { id: 'spareCapacityPct', label: 'Flag spare capacity below', value: 60, unit: '%' },
      { id: 'manyBerthsOver', label: 'Escalate when berths over limit exceed', value: 2, unit: 'count' },
    ],
  },
  terminal: {
    penalties: [
      { id: 'yardOcc', fact: 'yardOcc', label: 'Yard occupancy above comfort level', owner: 'Terminal Ops', weight: 1.5, floor: 80, cap: 30, unit: '%' },
      { id: 'craneDowntime', fact: 'craneDowntime', label: 'Average crane downtime', owner: 'Engineering', weight: 2, floor: 0, cap: 40, unit: '%' },
      { id: 'gateQueue', fact: 'gateQueue', label: 'Gate queue above target', owner: 'Terminal Ops', weight: 2, floor: 10, cap: 30, unit: 'trucks' },
    ],
    thresholds: [
      { id: 'yardCongestionPct', label: 'Yard congestion warning above', value: 85, unit: '%' },
      { id: 'craneDowntimePct', label: 'Crane downtime warning above', value: 10, unit: '%' },
      { id: 'gateQueueTrucks', label: 'Gate queue warning above', value: 15, unit: 'trucks' },
      { id: 'yardSparePct', label: 'Flag yard headroom below', value: 60, unit: '%' },
    ],
  },
  customs: {
    penalties: [
      { id: 'highRisk', fact: 'highRisk', label: 'High-risk declarations', owner: 'Customs', weight: 4, floor: 0, cap: 40, unit: 'count' },
      { id: 'delayedInsp', fact: 'delayedInsp', label: 'Agencies reporting inspection delays', owner: 'Trade Facilitation', weight: 8, floor: 0, cap: 40, unit: 'count' },
      { id: 'pendingInsp', fact: 'pendingInsp', label: 'Pending inspection backlog', owner: 'Customs', weight: 1, floor: 0, cap: 20, unit: 'count' },
    ],
    thresholds: [{ id: 'backlogWarn', label: 'Backlog warning above', value: 20, unit: 'items' }],
  },
  finance: {
    penalties: [
      { id: 'highRiskRecv', fact: 'highRiskRecv', label: 'High-risk receivable accounts', owner: 'CFO', weight: 6, floor: 0, cap: 40, unit: 'count' },
      { id: 'negativeVariance', fact: 'negativeVariance', label: 'Business units over budget', owner: 'CFO', weight: 5, floor: 0, cap: 40, unit: 'count' },
    ],
    thresholds: [],
  },
  asset: {
    penalties: [
      { id: 'lowHealth', fact: 'lowHealth', label: 'Assets below health floor', owner: 'Head of Engineering', weight: 7, floor: 0, cap: 45, unit: 'count' },
      { id: 'overdueMaint', fact: 'overdueMaint', label: 'Overdue maintenance work orders', owner: 'Maintenance', weight: 5, floor: 0, cap: 35, unit: 'count' },
    ],
    thresholds: [
      { id: 'healthFloor', label: 'Asset health floor', value: 50, unit: 'score' },
      { id: 'manyLowHealth', label: 'Escalate when low-health assets exceed', value: 3, unit: 'count' },
    ],
  },
  hse: {
    penalties: [
      { id: 'highSeverity', fact: 'highSeverity', label: 'High/critical safety incidents', owner: 'Head of HSE', weight: 15, floor: 0, cap: 60, unit: 'count' },
      { id: 'openIncidents', fact: 'openIncidents', label: 'Safety incidents still open', owner: 'Head of HSE', weight: 5, floor: 0, cap: 30, unit: 'count' },
      { id: 'highRiskNM', fact: 'highRiskNM', label: 'High-risk near misses', owner: 'Head of HSE', weight: 4, floor: 0, cap: 20, unit: 'count' },
      { id: 'expiredPermits', fact: 'expiredPermits', label: 'Permits to work already expired', owner: 'HSE Compliance', weight: 8, floor: 0, cap: 32, unit: 'count' },
      { id: 'expiringPermits', fact: 'expiringPermits', label: 'Permits to work expiring soon', owner: 'HSE Compliance', weight: 3, floor: 0, cap: 15, unit: 'count' },
    ],
    thresholds: [{ id: 'permitExpiryDays', label: 'Permit expiry lookahead', value: 7, unit: 'days' }],
  },
  customer: {
    penalties: [
      { id: 'highPriority', fact: 'highPriority', label: 'High-priority complaints', owner: 'CCO', weight: 8, floor: 0, cap: 40, unit: 'count' },
      { id: 'breaching', fact: 'breaching', label: 'Services breaching SLA', owner: 'CCO', weight: 10, floor: 0, cap: 50, unit: 'count' },
    ],
    thresholds: [{ id: 'slaFloorPct', label: 'SLA compliance floor', value: 90, unit: '%' }],
  },
  risk: {
    penalties: [
      { id: 'criticalRisks', fact: 'criticalRisks', label: 'Risks rated high or critical', owner: 'Chief Risk Officer', weight: 10, floor: 0, cap: 50, unit: 'count' },
      { id: 'notReady', fact: 'notReady', label: 'Continuity scenarios not ready', owner: 'Chief Risk Officer', weight: 8, floor: 0, cap: 40, unit: 'count' },
    ],
    thresholds: [],
  },
  weather: {
    penalties: [
      { id: 'activeEvents', fact: 'activeEvents', label: 'Active external disruptions', owner: 'COO', weight: 18, floor: 0, cap: 54, unit: 'count' },
    ],
    thresholds: [{ id: 'manyEvents', label: 'Escalate when active disruptions exceed', value: 1, unit: 'count' }],
  },
};

export function cloneRules<T>(rules: T): T {
  return JSON.parse(JSON.stringify(rules)) as T;
}
