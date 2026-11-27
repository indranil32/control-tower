/**
 * Field registry — taxonomy as data.
 *
 * Every system of record, its sheets and its columns are declared here once.
 * All three ingestion channels read this same definition:
 *
 *   web form   -> renders inputs from it
 *   CSV / XLSX -> validates and coerces uploaded columns against it
 *   inbound API -> validates posted JSON rows against it
 *
 * Adding a parameter or a whole new sheet is a configuration change here, not
 * a code change in three places. The scoring modules read columns by fuzzy
 * name (see readers.pick), so a source system renaming a header degrades to a
 * validation warning rather than a crash.
 */

import type { DomainId } from '../scoring/types';

export type FieldType = 'string' | 'number' | 'integer' | 'date' | 'datetime' | 'boolean' | 'enum';

export interface FieldDef {
  /** Canonical column name, matching what the scoring modules look for. */
  name: string;
  type: FieldType;
  required?: boolean;
  /** Allowed values for `enum`; also drives form select options. */
  values?: string[];
  unit?: string;
  /** Accepted alternative header spellings seen in source exports. */
  aliases?: string[];
  help?: string;
}

export interface SheetDef {
  /** Canonical sheet name as it appears in the workbook. */
  name: string;
  /** Substrings the scoring layer matches on, most specific first. */
  hints: string[];
  fields: FieldDef[];
}

export interface SystemDef {
  id: DomainId;
  label: string;
  short: string;
  /** Source system this stands in for, named for the ingest contract. */
  sourceSystem: string;
  sheets: SheetDef[];
}

const S = (name: string, type: FieldType = 'string', extra: Partial<FieldDef> = {}): FieldDef => ({ name, type, ...extra });

export const REGISTRY: SystemDef[] = [
  {
    id: 'pcs',
    label: 'Port Community System',
    short: 'PCS',
    sourceSystem: 'ATLP',
    sheets: [
      {
        name: 'Vessel Calls',
        hints: ['vessel call', 'vessel'],
        fields: [
          S('Vessel Name', 'string', { required: true }),
          S('IMO Number', 'string', { help: '7-digit IMO identifier' }),
          S('Voyage Number'),
          S('Shipping Line'),
          S('Agent'),
          S('ETA', 'datetime'),
          S('ATA', 'datetime'),
          S('ETD', 'datetime'),
          S('ATD', 'datetime'),
          S('Current Status', 'enum', { values: ['Inbound', 'Anchorage', 'Berthed', 'Departed'] }),
          S('Delay (Minutes)', 'integer', { unit: 'min', aliases: ['Delay'] }),
          S('Assigned Berth'),
          S('Pilot Assigned'),
          S('Tug Assigned'),
        ],
      },
      {
        name: 'Cargo Summary',
        hints: ['cargo summary', 'cargo'],
        fields: [
          S('Cargo Type', 'string', { required: true }),
          S('Import TEU', 'integer'),
          S('Export TEU', 'integer'),
          S('Transshipment TEU', 'integer'),
          S('Empty Containers', 'integer'),
          S('Hazardous Cargo', 'integer'),
          S('Reefer Containers', 'integer'),
        ],
      },
      {
        name: 'Trade Documents',
        hints: ['trade document', 'document'],
        fields: [
          S('Manifest Status', 'enum', { values: ['Complete', 'Pending', 'Draft'] }),
          S('Bill of Lading Status', 'enum', { values: ['Complete', 'Pending', 'Draft'] }),
          S('Delivery Order Status', 'enum', { values: ['Complete', 'Pending', 'Draft'] }),
          S('Customs Declaration Status', 'enum', { values: ['Cleared', 'Submitted', 'Draft'] }),
          S('Missing Documents', 'string', { help: 'Leave blank when nothing is missing' }),
          S('Inspection Required', 'enum', { values: ['Yes', 'No'] }),
        ],
      },
    ],
  },
  {
    id: 'harbour',
    label: 'Harbour Master & Marine Operations',
    short: 'Marine Ops',
    sourceSystem: 'ATLP / Marine Ops',
    sheets: [
      {
        name: 'Berth Utilisation',
        hints: ['berth utilisation', 'berth utilization', 'berth'],
        fields: [
          S('Berth', 'string', { required: true }),
          S('Occupancy %', 'number', { unit: '%', aliases: ['Occupancy'] }),
          S('Vessel Assigned'),
          S('Planned Departure', 'datetime'),
          S('Next Arrival'),
          S('Maintenance Window'),
        ],
      },
      {
        name: 'Marine Services',
        hints: ['marine services', 'marine'],
        fields: [S('Pilot Availability'), S('Tug Availability'), S('Mooring Crew'), S('Channel Availability')],
      },
      {
        name: 'Anchorage Queue',
        hints: ['anchorage queue', 'anchorage'],
        fields: [
          S('Vessel', 'string', { required: true }),
          S('Waiting Time', 'integer', { unit: 'min' }),
          S('Reason for Delay'),
        ],
      },
    ],
  },
  {
    id: 'terminal',
    label: 'Terminal Operations',
    short: 'Terminal',
    sourceSystem: 'CTOMS',
    sheets: [
      {
        name: 'Yard Operations',
        hints: ['yard operations', 'yard'],
        fields: [
          S('Yard Occupancy', 'number', { unit: '%' }),
          S('Available Capacity', 'number', { unit: '%' }),
          S('Reefer Slots', 'integer'),
          S('Dangerous Goods Area Utilisation', 'number', { unit: '%' }),
        ],
      },
      {
        name: 'Crane Productivity',
        hints: ['crane productivity', 'crane'],
        fields: [
          S('Crane ID', 'string', { required: true }),
          S('Moves per Hour', 'number'),
          S('Downtime', 'number', { unit: '%' }),
          S('Utilisation', 'number', { unit: '%' }),
        ],
      },
      {
        name: 'Gate Operations',
        hints: ['gate operations', 'gate'],
        fields: [
          S('Trucks Processed', 'integer'),
          S('Average Turnaround Time', 'number', { unit: 'min' }),
          S('Gate Queue Length', 'number', { unit: 'trucks' }),
          S('Peak Hour Traffic'),
        ],
      },
    ],
  },
  {
    id: 'customs',
    label: 'Customs & Trade Facilitation',
    short: 'Customs',
    sourceSystem: 'Risklab / Single Window',
    sheets: [
      {
        name: 'Customs Clearance',
        hints: ['customs clearance', 'clearance'],
        fields: [
          S('Declaration Number', 'string', { required: true }),
          S('Risk Category', 'enum', { values: ['Low', 'Medium', 'High'] }),
          S('Inspection Status', 'enum', { values: ['Not Required', 'Scheduled', 'In Progress', 'Complete'] }),
          S('Release Status', 'enum', { values: ['Released', 'Held'] }),
          S('Clearance Time', 'number', { unit: 'hrs' }),
        ],
      },
      {
        name: 'Inspections',
        hints: ['inspections', 'inspection'],
        fields: [
          S('Agency', 'string', { required: true }),
          S('Inspection Type', 'enum', { values: ['Physical', 'Document'] }),
          S('Pending', 'integer'),
          S('Completed', 'integer'),
          S('Delayed', 'integer'),
        ],
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finance & Commercial',
    short: 'Finance',
    sourceSystem: 'ERP',
    sheets: [
      {
        name: 'Revenue',
        hints: ['revenue'],
        fields: [
          S('Marine Dues', 'number'),
          S('Port Charges', 'number'),
          S('Storage Revenue', 'number'),
          S('Utility Revenue', 'number'),
          S('Concession Revenue', 'number'),
          S('Other Revenue', 'number'),
        ],
      },
      {
        name: 'Receivables',
        hints: ['receivables'],
        fields: [
          S('Customer', 'string', { required: true }),
          S('Outstanding Amount', 'number'),
          S('Ageing', 'enum', { values: ['15 days', '30 days', '45 days', '60 days', '90+ days'] }),
          S('Risk Rating', 'enum', { values: ['Low', 'Medium', 'High'] }),
        ],
      },
      {
        name: 'Budget vs Actual',
        hints: ['budget vs actual', 'budget'],
        fields: [
          S('Business Unit', 'string', { required: true }),
          S('Budget', 'number'),
          S('Actual', 'number'),
          S('Variance', 'number', { help: 'Negative means over budget' }),
        ],
      },
    ],
  },
  {
    id: 'asset',
    label: 'Enterprise Asset Management',
    short: 'Assets',
    sourceSystem: 'IBM Maximo',
    sheets: [
      {
        name: 'Asset Register',
        hints: ['asset register', 'register'],
        fields: [
          S('Asset ID', 'string', { required: true }),
          S('Asset Name', 'string', { required: true }),
          S('Asset Category'),
          S('Location'),
          S('Criticality', 'enum', { values: ['Low', 'Medium', 'High'] }),
          S('Current Health Score', 'number', { unit: 'score', help: '0-100' }),
          S('Remaining Useful Life'),
        ],
      },
      {
        name: 'Maintenance',
        hints: ['maintenance'],
        fields: [
          S('Work Order', 'string', { required: true }),
          S('Preventive or Corrective', 'enum', { values: ['Preventive', 'Corrective'] }),
          S('Status', 'enum', { values: ['Open', 'Scheduled', 'Completed'] }),
          S('Last Maintenance', 'date'),
          S('Next Maintenance', 'date'),
          S('Estimated Cost', 'number'),
        ],
      },
      {
        name: 'Asset Performance',
        hints: ['asset performance', 'performance'],
        fields: [
          S('Availability', 'number', { unit: '%' }),
          S('MTBF', 'number', { unit: 'hrs' }),
          S('MTTR', 'number', { unit: 'hrs' }),
          S('Failure Count', 'integer'),
          S('Downtime', 'number', { unit: 'hrs' }),
        ],
      },
    ],
  },
  {
    id: 'hse',
    label: 'Health, Safety & Environment',
    short: 'HSE',
    sourceSystem: 'SENYAR',
    sheets: [
      {
        name: 'Safety Incidents',
        hints: ['safety incidents', 'incidents'],
        fields: [
          S('Incident ID', 'string', { required: true }),
          S('Date', 'date'),
          S('Location'),
          S('Severity', 'enum', { values: ['Low', 'Medium', 'High', 'Critical'] }),
          S('Injury Classification'),
          S('Root Cause'),
          S('Status', 'enum', { values: ['Open', 'Closed'] }),
        ],
      },
      {
        name: 'Near Misses',
        hints: ['near misses', 'near miss'],
        fields: [
          S('Area', 'string', { required: true }),
          S('Description'),
          S('Risk Rating', 'enum', { values: ['Low', 'Medium', 'High'] }),
          S('Corrective Action'),
        ],
      },
      {
        name: 'Environmental',
        hints: ['environmental'],
        fields: [
          S('Oil Spill'),
          S('Air Quality'),
          S('Water Quality'),
          S('Waste Disposal'),
          S('Noise'),
          S('Carbon Emissions'),
        ],
      },
      {
        name: 'Permit to Work',
        hints: ['permit to work', 'permit'],
        fields: [
          S('Permit Number', 'string', { required: true }),
          S('Work Type'),
          S('Contractor'),
          S('Expiry', 'date'),
          S('Status', 'enum', { values: ['Active', 'Expired', 'Closed'] }),
        ],
      },
    ],
  },
  {
    id: 'customer',
    label: 'Customer Experience',
    short: 'Customer',
    sourceSystem: 'CRM',
    sheets: [
      {
        name: 'Complaints',
        hints: ['complaints'],
        fields: [
          S('Customer', 'string', { required: true }),
          S('Complaint Category'),
          S('Priority', 'enum', { values: ['Low', 'Medium', 'High'] }),
          S('Status', 'enum', { values: ['Open', 'In Progress', 'Resolved', 'Closed'] }),
          S('Resolution Time'),
        ],
      },
      {
        name: 'SLA Performance',
        hints: ['sla performance', 'sla'],
        fields: [
          S('Service', 'string', { required: true }),
          S('SLA Target', 'number'),
          S('Actual', 'number'),
          S('Compliance %', 'number', { unit: '%' }),
        ],
      },
    ],
  },
  {
    id: 'risk',
    label: 'Enterprise Risk',
    short: 'Risk',
    sourceSystem: 'GRC',
    sheets: [
      {
        name: 'Risk Register',
        hints: ['risk register'],
        fields: [
          S('Risk', 'string', { required: true }),
          S('Category'),
          S('Likelihood', 'enum', { values: ['Low', 'Medium', 'High'] }),
          S('Impact', 'enum', { values: ['Low', 'Medium', 'High', 'Critical'] }),
          S('Current Rating', 'enum', { values: ['Low', 'Medium', 'High', 'Critical'] }),
          S('Mitigation'),
          S('Risk Owner'),
        ],
      },
      {
        name: 'Business Continuity',
        hints: ['business continuity', 'continuity'],
        fields: [
          S('Scenario', 'string', { required: true }),
          S('Preparedness', 'enum', { values: ['None', 'Partial', 'Full'] }),
          S('Recovery Time Objective'),
          S('Current Status', 'enum', { values: ['Ready', 'Not Ready'] }),
        ],
      },
    ],
  },
  {
    id: 'weather',
    label: 'Weather & External Events',
    short: 'Weather',
    sourceSystem: 'Met feed / external',
    sheets: [
      {
        name: 'Weather',
        hints: ['weather'],
        fields: [
          S('Temperature'),
          S('Wind Speed'),
          S('Visibility'),
          S('Tide'),
          S('Wave Height'),
          S('Rainfall'),
        ],
      },
      {
        name: 'External Events',
        hints: ['external events', 'events'],
        fields: [
          S('Cyclone'),
          S('Strike'),
          S('Canal Disruption'),
          S('Geopolitical Event'),
          S('Shipping Advisory'),
        ],
      },
    ],
  },
];

export const SYSTEM_IDS = REGISTRY.map((s) => s.id);

export function getSystem(id: string): SystemDef | undefined {
  return REGISTRY.find((s) => s.id === id);
}

export function getSheet(systemId: string, sheetName: string): SheetDef | undefined {
  const sys = getSystem(systemId);
  if (!sys) return undefined;
  const lower = sheetName.trim().toLowerCase();
  return (
    sys.sheets.find((sh) => sh.name.toLowerCase() === lower) ??
    sys.sheets.find((sh) => sh.hints.some((h) => lower.includes(h.toLowerCase())))
  );
}
