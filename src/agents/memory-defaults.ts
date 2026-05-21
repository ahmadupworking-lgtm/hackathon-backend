import type { InsightBusinessDomain } from '../types/domain';

/**
 * Persistent precedent rows — mirrors MemoryAgent JSON/SQLite contract for demos + planner continuity.
 */
export interface MemoryRunRecord {
  runId: string;
  domain: InsightBusinessDomain | string;
  insightSummary: string;
  insightTypeTags: string[];
  actionsTaken: string[];
  simulatedOutcome: string;
  confidenceScore: number;
  timestamp: string;
}

export const DEMO_MEMORY_RUN_SEEDS: MemoryRunRecord[] = [
  {
    runId: 'seed_run_lhr_q3_2024',
    domain: 'retail',
    insightSummary: 'Lahore basket/order compression — Karachi stable Q3 2024',
    insightTypeTags: ['regional order decline', 'lahore', 'retail demand'],
    actionsTaken: ['Regional discount campaign — Lahore', 'Inventory rebalancing toward Lahore DC'],
    simulatedOutcome: '17% order recovery inside 21 days with churn contained below +0.4 pts',
    confidenceScore: 0.91,
    timestamp: '2024-08-18T12:00:00.000Z',
  },
  {
    runId: 'seed_run_freight_spike',
    domain: 'logistics',
    insightSummary: 'Elevated lead times on northern trunk routes after fuel surcharge wave',
    insightTypeTags: ['lead time', 'freight', 'route disruption'],
    actionsTaken: ['Dynamic routing optimization batch', 'Carrier SLA renegotiation playbook'],
    simulatedOutcome: 'Lead times normalized −18% vs spike baseline within two fulfillment cycles',
    confidenceScore: 0.84,
    timestamp: '2024-05-02T09:30:00.000Z',
  },
  {
    runId: 'seed_run_covenant_watch',
    domain: 'finance',
    insightSummary: 'Working capital squeeze threatened covenant headroom post supplier prepay shift',
    insightTypeTags: ['liquidity', 'working capital', 'covenant'],
    actionsTaken: ['13-week cash corridor rebuild', 'Vendor Net-45 harmonization wave'],
    simulatedOutcome: 'Liquidity coverage restored +12 pts vs trough; covenant stress flagged green',
    confidenceScore: 0.88,
    timestamp: '2023-11-27T15:45:00.000Z',
  },
  {
    runId: 'seed_run_tariff_policy',
    domain: 'policy',
    insightSummary: 'Import tariff surprise compressed discretionary SKU assortments',
    insightTypeTags: ['policy shock', 'tariff', 'sku'],
    actionsTaken: ['Assortment swap to domestic substitutes', 'Compliance memo + CX messaging refresh'],
    simulatedOutcome: 'Gross margin stabilized −40bps vs modeled worst case within a month',
    confidenceScore: 0.79,
    timestamp: '2024-02-14T11:10:00.000Z',
  },
  {
    runId: 'seed_run_supply_shortage',
    domain: 'supply-chain',
    insightSummary: 'Component shortage isolated to tier-2 suppliers — OEM exposure asymmetric',
    insightTypeTags: ['supply-chain', 'inventory', 'shortage'],
    actionsTaken: ['Dual-source onboarding sprint', 'Safety stock bump + alternate BOM'],
    simulatedOutcome: 'Fill rate rebound +9 pts; stockouts concentrated SKUs cut by half',
    confidenceScore: 0.83,
    timestamp: '2024-06-30T08:00:00.000Z',
  },
];
