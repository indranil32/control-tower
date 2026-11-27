/**
 * The ten domain summarizers.
 *
 * Each derives FACTS from its sheets (domain logic, which genuinely varies and
 * so stays in code), then hands those facts to the configured rules for
 * scoring and flagging. Signature is always (sheets, rules) -> summary | null;
 * null means "no data for this system", which is distinct from a score of 0.
 *
 * These are siblings implementing one interface and are kept together so their
 * conventions can be compared at a glance. If this file outgrows review, split
 * it one file per domain — the contract is already the seam.
 */

import { applyPenalties, thr } from './engine';
import {
  avg,
  findSheet,
  fmtMoney,
  isPastDate,
  isWithinDays,
  num,
  pick,
  round,
  round1,
  sum,
  truthy,
} from './readers';
import type { DomainDefinition, DomainRules, DomainSummary, Flag, Sheets } from './types';

function summarizePCS(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const vessels = findSheet(sheets, ['vessel call', 'vessel']);
  const cargo = findSheet(sheets, ['cargo summary', 'cargo']);
  const docs = findSheet(sheets, ['trade document', 'document']);
  if (!vessels.length && !cargo.length && !docs.length) return null;

  const severeDelayMin = thr(rules, 'severeDelayMin', 180);

  const delayRows = vessels.map((v) => ({
    name: String(pick(v, ['Vessel Name', 'Vessel']) ?? 'Unnamed vessel'),
    delay: num(pick(v, ['Delay (Minutes)', 'Delay'])),
  }));
  const delayed = delayRows.filter((r) => r.delay > 0);
  const avgDelay = round(avg(delayed.map((d) => d.delay)));
  const maxDelay = delayRows.length ? Math.max(...delayRows.map((d) => d.delay)) : 0;
  const topDelayed = [...delayed].sort((a, b) => b.delay - a.delay).slice(0, 3);

  const importTEU = sum(cargo.map((c) => num(pick(c, ['Import TEU']))));
  const exportTEU = sum(cargo.map((c) => num(pick(c, ['Export TEU']))));
  const transTEU = sum(cargo.map((c) => num(pick(c, ['Transshipment TEU']))));
  const totalTEU = round(importTEU + exportTEU + transTEU);

  const missingDocs = docs.filter((d) => truthy(pick(d, ['Missing Documents']))).length;
  const inspectionReq = docs.filter((d) => truthy(pick(d, ['Inspection Required']))).length;

  const facts = {
    vesselCount: vessels.length,
    delayed: delayed.length,
    delayRatio: vessels.length ? delayed.length / vessels.length : 0,
    avgDelay,
    maxDelay,
    totalTEU,
    missingDocs,
    inspectionReq,
    docCount: docs.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (delayed.length > 0) {
    flags.push({
      type: 'risk',
      severity: maxDelay > severeDelayMin ? 3 : 2,
      text: `${delayed.length} of ${vessels.length} vessel calls delayed, averaging ${avgDelay} min (worst ${maxDelay} min). Top: ${topDelayed.map((d) => d.name).join(', ') || '—'}.`,
    });
  }
  if (missingDocs > 0) {
    flags.push({ type: 'risk', severity: 2, text: `${missingDocs} vessel call(s) held up by missing trade documentation.` });
  }
  if (delayed.length === 0 && vessels.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: `All ${vessels.length} vessel calls tracking on schedule — a clean window to accept additional traffic.` });
  }
  if (totalTEU > 0 && missingDocs === 0) {
    flags.push({ type: 'opportunity', severity: 1, text: `Trade documentation fully clear across ${docs.length} shipment record(s) — no clearance bottleneck.` });
  }

  return {
    headline: delayed.length > 0 ? `${delayed.length} vessel(s) delayed, avg ${avgDelay} min` : `${vessels.length} vessel calls, all on schedule`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Vessel Calls', value: vessels.length },
      { label: 'Delayed', value: delayed.length },
      { label: 'Total TEU', value: totalTEU.toLocaleString() },
      { label: 'Missing Docs', value: missingDocs },
    ],
    flags,
  };
}

function summarizeHarbour(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const berths = findSheet(sheets, ['berth utilisation', 'berth utilization', 'berth']);
  const marine = findSheet(sheets, ['marine services', 'marine']);
  const anchorage = findSheet(sheets, ['anchorage queue', 'anchorage']);
  if (!berths.length && !marine.length && !anchorage.length) return null;

  const overUtilPct = thr(rules, 'berthOverUtilPct', 90);
  const longWaitMin = thr(rules, 'longWaitMin', 180);
  const sparePct = thr(rules, 'spareCapacityPct', 60);
  const manyOver = thr(rules, 'manyBerthsOver', 2);

  const avgOcc = round(avg(berths.map((b) => num(pick(b, ['Occupancy %', 'Occupancy'])))));
  const overUtilised = berths.filter((b) => num(pick(b, ['Occupancy %', 'Occupancy'])) > overUtilPct);
  const avgWait = round(avg(anchorage.map((a) => num(pick(a, ['Waiting Time'])))));

  const facts = {
    berthCount: berths.length,
    avgOcc,
    overUtilised: overUtilised.length,
    anchorageCount: anchorage.length,
    avgWait,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (overUtilised.length > 0) {
    flags.push({
      type: 'risk',
      severity: overUtilised.length > manyOver ? 3 : 2,
      text: `${overUtilised.length} berth(s) running over ${overUtilPct}% occupancy: ${overUtilised.map((b) => pick(b, ['Berth'])).join(', ')}.`,
    });
  }
  if (anchorage.length > 0) {
    flags.push({
      type: 'risk',
      severity: avgWait > longWaitMin ? 3 : 2,
      text: `${anchorage.length} vessel(s) queuing at anchorage, averaging ${avgWait} min wait.`,
    });
  }
  if (avgOcc > 0 && avgOcc < sparePct) {
    flags.push({ type: 'opportunity', severity: 1, text: `Berth utilisation averaging just ${avgOcc}% — spare capacity to accommodate additional calls.` });
  }

  return {
    headline: overUtilised.length > 0 ? `${overUtilised.length} berth(s) over-utilised` : `Berths averaging ${avgOcc}% occupancy`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Avg Berth Occupancy', value: `${avgOcc}%` },
      { label: 'Over-utilised Berths', value: overUtilised.length },
      { label: 'Anchorage Queue', value: anchorage.length },
      { label: 'Avg Wait', value: `${avgWait} min` },
    ],
    flags,
  };
}

function summarizeTerminal(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const yard = findSheet(sheets, ['yard operations', 'yard']);
  const crane = findSheet(sheets, ['crane productivity', 'crane']);
  const gate = findSheet(sheets, ['gate operations', 'gate']);
  if (!yard.length && !crane.length && !gate.length) return null;

  const congestionPct = thr(rules, 'yardCongestionPct', 85);
  const downtimePct = thr(rules, 'craneDowntimePct', 10);
  const queueTrucks = thr(rules, 'gateQueueTrucks', 15);
  const sparePct = thr(rules, 'yardSparePct', 60);

  const yardOcc = avg(yard.map((y) => num(pick(y, ['Yard Occupancy']))));
  const craneDowntime = avg(crane.map((c) => num(pick(c, ['Downtime']))));
  const craneMoves = avg(crane.map((c) => num(pick(c, ['Moves per Hour']))));
  const gateTurnaround = avg(gate.map((g) => num(pick(g, ['Average Turnaround Time']))));
  const gateQueue = avg(gate.map((g) => num(pick(g, ['Gate Queue Length']))));

  const facts = {
    yardOcc: round1(yardOcc),
    craneDowntime: round1(craneDowntime),
    craneMoves: round(craneMoves),
    gateTurnaround: round(gateTurnaround),
    gateQueue: round1(gateQueue),
    craneCount: crane.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (yardOcc > congestionPct) flags.push({ type: 'risk', severity: 2, text: `Yard occupancy averaging ${round(yardOcc)}% — congestion building.` });
  if (craneDowntime > downtimePct) flags.push({ type: 'risk', severity: 2, text: `Crane downtime averaging ${round(craneDowntime)}% — productivity at risk.` });
  if (gateQueue > queueTrucks) flags.push({ type: 'risk', severity: 2, text: `Gate queue averaging ${round(gateQueue)} trucks — turnaround delays likely.` });
  if (yardOcc > 0 && yardOcc < sparePct) flags.push({ type: 'opportunity', severity: 1, text: `Yard occupancy at ${round(yardOcc)}% — headroom for additional throughput.` });

  return {
    headline: craneDowntime > downtimePct ? `Crane downtime at ${round(craneDowntime)}%` : `Terminal running at ${round(yardOcc)}% yard occupancy`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Yard Occupancy', value: `${round(yardOcc)}%` },
      { label: 'Crane Moves/hr', value: round(craneMoves) },
      { label: 'Gate Turnaround', value: `${round(gateTurnaround)} min` },
      { label: 'Gate Queue', value: round(gateQueue) },
    ],
    flags,
  };
}

function summarizeCustoms(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const clearance = findSheet(sheets, ['customs clearance', 'clearance']);
  const inspections = findSheet(sheets, ['inspections', 'inspection']);
  if (!clearance.length && !inspections.length) return null;

  const backlogWarn = thr(rules, 'backlogWarn', 20);

  const highRisk = clearance.filter((c) => String(pick(c, ['Risk Category']) ?? '').toLowerCase().includes('high'));
  const avgClear = avg(clearance.map((c) => num(pick(c, ['Clearance Time']))));
  const delayedInsp = inspections.filter((i) => num(pick(i, ['Delayed'])) > 0);
  const pendingInsp = round(sum(inspections.map((i) => num(pick(i, ['Pending'])))));

  const facts = {
    declarations: clearance.length,
    highRisk: highRisk.length,
    avgClear: round(avgClear),
    delayedInsp: delayedInsp.length,
    pendingInsp,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (highRisk.length > 0) flags.push({ type: 'risk', severity: 2, text: `${highRisk.length} declaration(s) flagged high-risk for customs review.` });
  if (delayedInsp.length > 0) flags.push({ type: 'risk', severity: 2, text: `${delayedInsp.length} agency/agencies reporting inspection delays.` });
  if (pendingInsp > backlogWarn) flags.push({ type: 'risk', severity: 2, text: `Inspection backlog of ${pendingInsp} pending items.` });
  if (highRisk.length === 0 && delayedInsp.length === 0 && clearance.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'No high-risk declarations or inspection delays — clearance pipeline is clean.' });
  }

  return {
    headline: highRisk.length > 0 ? `${highRisk.length} high-risk declaration(s)` : `${clearance.length} declarations processing cleanly`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Declarations', value: clearance.length },
      { label: 'High Risk', value: highRisk.length },
      { label: 'Avg Clearance Time', value: `${round(avgClear)} hrs` },
      { label: 'Pending Inspections', value: pendingInsp },
    ],
    flags,
  };
}

function summarizeFinance(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const revenue = findSheet(sheets, ['revenue']);
  const receivables = findSheet(sheets, ['receivables']);
  const budget = findSheet(sheets, ['budget vs actual', 'budget']);
  if (!revenue.length && !receivables.length && !budget.length) return null;

  const revenueCats = ['Marine Dues', 'Port Charges', 'Storage Revenue', 'Utility Revenue', 'Concession Revenue', 'Other Revenue'];
  const totalRevenue = sum(revenue.flatMap((r) => revenueCats.map((c) => num(pick(r, [c])))));
  const outstandingTotal = sum(receivables.map((r) => num(pick(r, ['Outstanding Amount']))));
  const highRiskRecv = receivables.filter((r) => String(pick(r, ['Risk Rating']) ?? '').toLowerCase().includes('high'));
  const negativeVariance = budget.filter((b) => num(pick(b, ['Variance'])) < 0);
  const worstVariance = [...budget].sort((a, b) => num(pick(a, ['Variance'])) - num(pick(b, ['Variance']))).slice(0, 3);
  const highRiskAmount = round(sum(highRiskRecv.map((r) => num(pick(r, ['Outstanding Amount'])))));

  const facts = {
    totalRevenue: round(totalRevenue),
    outstandingTotal: round(outstandingTotal),
    highRiskRecv: highRiskRecv.length,
    highRiskAmount,
    negativeVariance: negativeVariance.length,
    businessUnits: budget.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (highRiskRecv.length > 0) {
    flags.push({
      type: 'risk',
      severity: 2,
      text: `${highRiskRecv.length} customer(s) carrying high-risk outstanding balances totaling ${fmtMoney(highRiskAmount)}.`,
    });
  }
  if (negativeVariance.length > 0) {
    flags.push({
      type: 'risk',
      severity: 2,
      text: `${negativeVariance.length} business unit(s) running budget deficits — worst: ${worstVariance.map((b) => pick(b, ['Business Unit'])).join(', ')}.`,
    });
  }
  if (negativeVariance.length === 0 && budget.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'All tracked business units are within or above budget this period.' });
  }

  return {
    headline: negativeVariance.length > 0 ? `${negativeVariance.length} unit(s) over budget` : `Revenue ${fmtMoney(totalRevenue)}, budget on track`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Total Revenue', value: fmtMoney(totalRevenue) },
      { label: 'Outstanding', value: fmtMoney(outstandingTotal) },
      { label: 'High-Risk Receivables', value: highRiskRecv.length },
      { label: 'Units Over Budget', value: negativeVariance.length },
    ],
    flags,
  };
}

function summarizeAsset(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const register = findSheet(sheets, ['asset register', 'register']);
  const maintenance = findSheet(sheets, ['maintenance']);
  const performance = findSheet(sheets, ['asset performance', 'performance']);
  if (!register.length && !maintenance.length && !performance.length) return null;

  const healthFloor = thr(rules, 'healthFloor', 50);
  const manyLowHealth = thr(rules, 'manyLowHealth', 3);

  const lowHealth = register.filter(
    (a) => pick(a, ['Current Health Score']) !== undefined && num(pick(a, ['Current Health Score'])) < healthFloor,
  );
  const overdueMaint = maintenance.filter((m) => isPastDate(pick(m, ['Next Maintenance'])));
  const avgAvail = avg(performance.map((p) => num(pick(p, ['Availability']))));

  const facts = {
    assetCount: register.length,
    lowHealth: lowHealth.length,
    overdueMaint: overdueMaint.length,
    avgAvail: round(avgAvail),
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (lowHealth.length > 0) {
    flags.push({
      type: 'risk',
      severity: lowHealth.length > manyLowHealth ? 3 : 2,
      text: `${lowHealth.length} asset(s) below a health score of ${healthFloor} — candidates for replacement: ${lowHealth.slice(0, 3).map((a) => pick(a, ['Asset Name'])).join(', ')}.`,
    });
  }
  if (overdueMaint.length > 0) {
    flags.push({ type: 'risk', severity: 2, text: `${overdueMaint.length} maintenance work order(s) overdue.` });
  }
  if (lowHealth.length === 0 && register.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: `Asset fleet health is strong across ${register.length} tracked assets — no near-term capex pressure.` });
  }

  return {
    headline: lowHealth.length > 0 ? `${lowHealth.length} asset(s) below health threshold` : `Asset base healthy across ${register.length} assets`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Assets Tracked', value: register.length },
      { label: `Low Health (<${healthFloor})`, value: lowHealth.length },
      { label: 'Overdue Maintenance', value: overdueMaint.length },
      { label: 'Avg Availability', value: `${round(avgAvail)}%` },
    ],
    flags,
  };
}

function summarizeHSE(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const incidents = findSheet(sheets, ['safety incidents', 'incidents']);
  const nearMiss = findSheet(sheets, ['near misses', 'near miss']);
  const environmental = findSheet(sheets, ['environmental']);
  const permits = findSheet(sheets, ['permit to work', 'permit']);
  if (!incidents.length && !nearMiss.length && !environmental.length && !permits.length) return null;

  const permitDays = thr(rules, 'permitExpiryDays', 7);

  const openIncidents = incidents.filter((i) => !String(pick(i, ['Status']) ?? '').toLowerCase().includes('closed'));
  const highSeverity = incidents.filter((i) => /high|critical/i.test(String(pick(i, ['Severity']) ?? '')));
  const highRiskNM = nearMiss.filter((n) => /high/i.test(String(pick(n, ['Risk Rating']) ?? '')));
  // Already lapsed vs about to lapse are tracked separately: work proceeding
  // under an expired permit is a live compliance breach, not a reminder.
  const expiredPermits = permits.filter((p) => isPastDate(pick(p, ['Expiry'])));
  const expiringPermits = permits.filter((p) => isWithinDays(pick(p, ['Expiry']), permitDays));

  const facts = {
    incidentCount: incidents.length,
    openIncidents: openIncidents.length,
    highSeverity: highSeverity.length,
    highRiskNM: highRiskNM.length,
    expiredPermits: expiredPermits.length,
    expiringPermits: expiringPermits.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (highSeverity.length > 0) flags.push({ type: 'risk', severity: 3, text: `${highSeverity.length} high/critical severity safety incident(s) recorded.` });
  if (openIncidents.length > 0) flags.push({ type: 'risk', severity: 2, text: `${openIncidents.length} safety incident(s) still open.` });
  if (highRiskNM.length > 0) flags.push({ type: 'risk', severity: 2, text: `${highRiskNM.length} near-miss report(s) rated high risk.` });
  if (expiredPermits.length > 0) {
    flags.push({ type: 'risk', severity: 3, text: `${expiredPermits.length} permit(s) to work have EXPIRED — verify no work is proceeding under them.` });
  }
  if (expiringPermits.length > 0) {
    flags.push({ type: 'risk', severity: 1, text: `${expiringPermits.length} permit(s) to work expiring within ${permitDays} days.` });
  }
  if (highSeverity.length === 0 && openIncidents.length === 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'No open high-severity safety incidents — HSE posture is stable.' });
  }

  return {
    headline: highSeverity.length > 0 ? `${highSeverity.length} high-severity incident(s)` : 'No open high-severity incidents',
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Open Incidents', value: openIncidents.length },
      { label: 'High Severity', value: highSeverity.length },
      { label: 'High-Risk Near Misses', value: highRiskNM.length },
      { label: 'Permits Expired', value: expiredPermits.length },
      { label: 'Permits Expiring', value: expiringPermits.length },
    ],
    flags,
  };
}

function summarizeCustomer(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const complaints = findSheet(sheets, ['complaints']);
  const sla = findSheet(sheets, ['sla performance', 'sla']);
  if (!complaints.length && !sla.length) return null;

  const slaFloor = thr(rules, 'slaFloorPct', 90);

  const openComplaints = complaints.filter((c) => !/closed|resolved/i.test(String(pick(c, ['Status']) ?? '')));
  const highPriority = complaints.filter((c) => /high/i.test(String(pick(c, ['Priority']) ?? '')));
  const avgCompliance = avg(sla.map((s) => num(pick(s, ['Compliance %']))));
  const breaching = sla.filter(
    (s) => pick(s, ['Compliance %']) !== undefined && num(pick(s, ['Compliance %'])) < slaFloor,
  );

  const facts = {
    complaintCount: complaints.length,
    openComplaints: openComplaints.length,
    highPriority: highPriority.length,
    avgCompliance: round(avgCompliance),
    breaching: breaching.length,
    servicesTracked: sla.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (highPriority.length > 0) flags.push({ type: 'risk', severity: 2, text: `${highPriority.length} high-priority complaint(s) still open.` });
  if (breaching.length > 0) {
    flags.push({
      type: 'risk',
      severity: 2,
      text: `${breaching.length} service(s) breaching the ${slaFloor}% SLA floor — average compliance ${round(avgCompliance)}%.`,
    });
  }
  if (breaching.length === 0 && sla.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'All tracked services are meeting SLA targets.' });
  }

  return {
    headline: breaching.length > 0 ? `${breaching.length} service(s) breaching SLA` : `SLA compliance averaging ${round(avgCompliance)}%`,
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Open Complaints', value: openComplaints.length },
      { label: 'High Priority', value: highPriority.length },
      { label: 'Avg SLA Compliance', value: `${round(avgCompliance)}%` },
      { label: 'Services Breaching', value: breaching.length },
    ],
    flags,
  };
}

function summarizeRisk(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const register = findSheet(sheets, ['risk register']);
  const continuity = findSheet(sheets, ['business continuity', 'continuity']);
  if (!register.length && !continuity.length) return null;

  const criticalRisks = register.filter((r) => /high|critical/i.test(String(pick(r, ['Current Rating']) ?? '')));

  // Must be an exact match, not a substring test: "Not Ready" contains "Ready",
  // so /ready/i counts every unready scenario as ready. A blank status is
  // treated as unknown rather than as a breach.
  const notReady = continuity.filter((c) => {
    const status = String(pick(c, ['Current Status']) ?? '').trim().toLowerCase();
    return status !== '' && status !== 'ready';
  });

  const facts = {
    riskCount: register.length,
    criticalRisks: criticalRisks.length,
    notReady: notReady.length,
    scenarios: continuity.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (criticalRisks.length > 0) {
    flags.push({
      type: 'risk',
      severity: 3,
      text: `${criticalRisks.length} enterprise risk(s) rated high/critical — top: ${criticalRisks.slice(0, 3).map((r) => pick(r, ['Risk'])).join(', ')}.`,
    });
  }
  if (notReady.length > 0) flags.push({ type: 'risk', severity: 2, text: `${notReady.length} business continuity scenario(s) not marked ready.` });
  if (criticalRisks.length === 0 && register.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'No risks currently rated high/critical across the register.' });
  }

  return {
    headline: criticalRisks.length > 0 ? `${criticalRisks.length} high/critical risk(s)` : 'Risk register clear of high/critical items',
    score,
    breakdown,
    facts,
    metrics: [
      { label: 'Risks Tracked', value: register.length },
      { label: 'High/Critical', value: criticalRisks.length },
      { label: 'BC Scenarios Not Ready', value: notReady.length },
    ],
    flags,
  };
}

function summarizeWeather(sheets: Sheets, rules: DomainRules): DomainSummary | null {
  const weather = findSheet(sheets, ['weather']);
  const events = findSheet(sheets, ['external events', 'events']);
  if (!weather.length && !events.length) return null;

  const manyEvents = thr(rules, 'manyEvents', 1);

  const latest = weather[weather.length - 1] ?? weather[0];
  const eventFields = ['Cyclone', 'Strike', 'Canal Disruption', 'Geopolitical Event', 'Shipping Advisory'];
  const activeEvents = events.filter((e) => eventFields.some((f) => truthy(pick(e, [f]))));

  const facts = {
    activeEvents: activeEvents.length,
    eventRows: events.length,
    readings: weather.length,
  };

  const { score, breakdown } = applyPenalties(facts, rules.penalties);
  const flags: Flag[] = [];

  if (activeEvents.length > 0) {
    flags.push({
      type: 'risk',
      severity: activeEvents.length > manyEvents ? 3 : 2,
      text: `${activeEvents.length} external disruption event(s) active with potential to affect throughput.`,
    });
  } else if (events.length > 0) {
    flags.push({ type: 'opportunity', severity: 1, text: 'No active external disruption events reported.' });
  }

  const metrics = [];
  if (latest) {
    for (const label of ['Wind Speed', 'Visibility', 'Wave Height']) {
      const v = pick(latest, [label]);
      if (v !== undefined) metrics.push({ label, value: String(v) });
    }
  }
  metrics.push({ label: 'Active Disruptions', value: activeEvents.length });

  return {
    headline: activeEvents.length > 0 ? `${activeEvents.length} active external disruption(s)` : 'No active weather/external disruptions',
    score,
    breakdown,
    facts,
    metrics,
    flags,
  };
}

export const DOMAINS: DomainDefinition[] = [
  { id: 'pcs', label: 'Port Community System', short: 'PCS', sheetHint: 'Vessel Calls · Cargo Summary · Trade Documents', summarize: summarizePCS },
  { id: 'harbour', label: 'Harbour Master & Marine Ops', short: 'Marine Ops', sheetHint: 'Berth Utilisation · Marine Services · Anchorage Queue', summarize: summarizeHarbour },
  { id: 'terminal', label: 'Terminal Operations', short: 'Terminal', sheetHint: 'Yard Operations · Crane Productivity · Gate Operations', summarize: summarizeTerminal },
  { id: 'customs', label: 'Customs & Trade Facilitation', short: 'Customs', sheetHint: 'Customs Clearance · Inspections', summarize: summarizeCustoms },
  { id: 'finance', label: 'Finance & Commercial', short: 'Finance', sheetHint: 'Revenue · Receivables · Budget vs Actual', summarize: summarizeFinance },
  { id: 'asset', label: 'Enterprise Asset Management', short: 'Assets', sheetHint: 'Asset Register · Maintenance · Asset Performance', summarize: summarizeAsset },
  { id: 'hse', label: 'Health, Safety & Environment', short: 'HSE', sheetHint: 'Safety Incidents · Near Misses · Environmental · Permit to Work', summarize: summarizeHSE },
  { id: 'customer', label: 'Customer Experience', short: 'Customer', sheetHint: 'Complaints · SLA Performance', summarize: summarizeCustomer },
  { id: 'risk', label: 'Enterprise Risk', short: 'Risk', sheetHint: 'Risk Register · Business Continuity', summarize: summarizeRisk },
  { id: 'weather', label: 'Weather & External Events', short: 'Weather', sheetHint: 'Weather · External Events', summarize: summarizeWeather },
];
