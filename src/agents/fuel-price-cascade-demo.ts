import { v4 as uuid } from 'uuid';

import { ImpactAgent } from './impact-agent';
import { MemoryAgent } from './memory-agent';
import { OutcomeAgent } from './outcome-agent';
import { SimulationAgent } from './simulation-agent';
import type { EmitTrace } from './pipeline-types';
import type { RunInput } from './pipeline-types';
import { PipelinePausedForApproval } from '../utils/errors';
import { validate } from '../services/schema-validator';
import { getStateStore } from '../services/state-store';
import type {
  ActionPlan,
  CascadeTimelineNode,
  IngestedContent,
  InsightReport,
  Phase,
  RankedCandidateAction,
  SimulationResult,
} from '../types/domain';

/** Canonical WOW preset — Punjab fuel shock + parallel sandbox simulation. */
export const FUEL_PRICE_CASCADE_PROMPT =
  'Fuel prices increased 20% across Punjab region';

function punjabFuelInsight(contentId: string): InsightReport {
  const report: InsightReport = {
    contentId,
    generatedAt: new Date().toISOString(),
    businessDomain: 'supply-chain',
    qualitativeFacts: [
      {
        statement:
          'Logistics leadership flagged a 20% diesel uplift concentrated on Punjab long-haul routes.',
        polarity: 'negative',
        confidence: 0.91,
      },
      {
        statement:
          'Fulfillment SLAs are still green but dispatcher queues show early elongation on fringe postal codes.',
        polarity: 'negative',
        confidence: 0.74,
      },
    ],
    quantitativeVectors: [
      {
        metric: 'fuel_cost_index',
        value: 120,
        unit: '%',
        deltaPct: 20,
        window: 'WoW',
      },
      {
        metric: 'delivery_margin_pct',
        value: 6.2,
        unit: 'pct',
        deltaPct: -8,
        window: 'projected_14d',
      },
    ],
    entities: [
      { type: 'region', value: 'punjab-pakistan' },
      { type: 'channel', value: 'last-mile' },
    ],
    businessImpacts: [
      {
        area: 'supply-chain',
        severity: 'high',
        rationale:
          'Primary: logistics unit costs rose ~20%, forcing delivery pricing discipline or margin bleed.',
      },
      {
        area: 'retention',
        severity: 'warn',
        rationale:
          'Secondary: latent fulfillment latency shows early correlation with churn when pricing lag persists.',
      },
      {
        area: 'operations',
        severity: 'warn',
        rationale:
          'Tertiary: inventory positioning remains fuel-heavy; reroutes can trim exposure before peak.',
      },
    ],
    causalInsights: [
      {
        fact: 'Fuel shock propagates into variable delivery cost within two routing hops.',
        rootCauseHypothesis: 'Static zone pricing cannot absorb a synchronized diesel uplift.',
        evidenceForHypothesis: 'Margin telemetry shows compression starting on longest-mile lanes.',
        alternativeHypotheses: ['Demand softness unrelated to fuel.', 'Temporary contractor surcharge noise.'],
        confidence: 0.84,
        confidenceLabel: 'high',
        surprisingInsight: false,
      },
    ],
  };
  validate<InsightReport>('InsightReport', report);
  return report;
}

function punjabFuelIngestion(rawText: string): IngestedContent {
  const contentId = uuid();
  const ing: IngestedContent = {
    id: contentId,
    rawText,
    language: 'en',
    sourceType: 'ops-alert',
    inputKind: 'text',
    ingestedAt: new Date().toISOString(),
    sourceHint: 'preset:FuelPriceCascade',
  };
  validate<IngestedContent>('IngestedContent', ing);
  return ing;
}

function buildFuelPriceCascadePlan(contentId: string): ActionPlan {
  const mkPricing = (): RankedCandidateAction => ({
    id: `act_${uuid()}`,
    title: 'Update delivery pricing by zone (+8% on high-fuel Punjab routes)',
    description:
      'Dynamic surcharge matrix keyed off lane-level fuel intensity; Punjab fringe routes absorb the +8% uplift while urban cores step +4%.',
    category: 'pricing',
    targetEntity: { type: 'region', value: 'punjab-pakistan' },
    metric: 'delivery_margin_pct',
    expectedDeltaPct: 8,
    evaluationWindowDays: 21,
    playbook: [
      'Publish lane-level surcharge table behind pricing-config feature flag.',
      'Replay quotes against finance guardrails before flipping traffic to 100%.',
      'Instrument checkout funnel for 48h regression watch.',
    ],
    rollbackPlan: ['Disable Punjab surcharge tier.', 'Revert to prior quote matrix snapshot.'],
    riskScore: 0.31,
    rank: 1,
    expectedROI: 87,
    feasibilityScore: 0.74,
    timeToImpact: '2 weeks',
    riskLevel: 'medium',
    riskDescription: 'Pricing swings can spike ticket volume if comms lag.',
    confidence: 0.89,
  });

  const mkComms = (): RankedCandidateAction => ({
    id: `act_${uuid()}`,
    title: 'Launch proactive customer notification on fee adjustments',
    description:
      'Omni-channel proactive notice explaining external fuel benchmark + protective SLAs.',
    category: 'comms',
    targetEntity: { type: 'region', value: 'punjab-pakistan' },
    metric: 'churn_pct',
    expectedDeltaPct: -4.2,
    evaluationWindowDays: 14,
    playbook: [
      'Draft concise FAQ referencing external diesel index.',
      'Schedule SMS + email drip synchronized with pricing flag.',
      'Arm CX macros with approved talking points.',
    ],
    rollbackPlan: ['Pause outbound journeys.', 'Revert FAQ drawer copy.'],
    riskScore: 0.24,
    rank: 1,
    expectedROI: 62,
    feasibilityScore: 0.82,
    timeToImpact: '10 days',
    riskLevel: 'low',
    riskDescription: 'Volume risk if messaging hits non-affected cohorts.',
    confidence: 0.81,
  });

  const mkInventory = (): RankedCandidateAction => ({
    id: `act_${uuid()}`,
    title: 'Reroute inventory to minimize fuel-heavy last-mile legs',
    description:
      'Shift safety stock toward urban hubs + partner lockers to shorten median delivery distance.',
    category: 'inventory',
    targetEntity: { type: 'channel', value: 'last-mile' },
    metric: 'fuel_liters_per_drop',
    expectedDeltaPct: -11,
    evaluationWindowDays: 28,
    playbook: [
      'Run network solver with updated diesel cost curve.',
      'Stage transfers overnight to avoid SLA dips.',
      'Tie replenishment cadence to projected order mix.',
    ],
    rollbackPlan: ['Cancel pending transfers.', 'Restore prior stocking policy JSON.'],
    riskScore: 0.28,
    rank: 1,
    expectedROI: 71,
    feasibilityScore: 0.69,
    timeToImpact: '3 weeks',
    riskLevel: 'medium',
    riskDescription: 'Transfer workload spikes warehouse ops during transition.',
    confidence: 0.83,
  });

  const a1 = mkPricing();
  const a2 = mkComms();
  const a3 = mkInventory();

  const altBundle = {
    impactArea: 'supply-chain',
    impactRationale:
      'Primary: logistics unit costs rose ~20%, forcing delivery pricing discipline or margin bleed.',
    candidates: [
      a1,
      {
        ...a1,
        id: `act_${uuid()}`,
        rank: 2,
        title: `${a1.title} — delayed rollout`,
        expectedDeltaPct: 5.5,
        expectedROI: 64,
        feasibilityScore: 0.88,
        timeToImpact: '5 weeks',
        riskLevel: 'low' as const,
        riskDescription: 'Safer change budget but prolongs margin leak.',
        confidence: 0.74,
      },
      {
        ...a1,
        id: `act_${uuid()}`,
        rank: 3,
        title: `${a1.title} — micro-surcharge only`,
        expectedDeltaPct: 3,
        expectedROI: 48,
        feasibilityScore: 0.94,
        timeToImpact: '8 weeks',
        riskLevel: 'low' as const,
        riskDescription: 'Minimal customer friction; insufficient recovery velocity.',
        confidence: 0.66,
      },
    ],
    rejectionByRank: {
      '2': 'Slower margin recovery incompatible with current diesel trajectory.',
      '3': 'ROI too low versus autonomous ROI gate for high-severity shocks.',
    },
  };

  const plan: ActionPlan = {
    contentId,
    generatedAt: new Date().toISOString(),
    actions: [a1, a2, a3],
    alternativeBundles: [altBundle],
    selectionRationale: {
      selectedAction: 'Parallel bundle: Pricing + Comms + Inventory',
      reason:
        'Autonomous planner elected to run three orthogonal levers concurrently: recover unit economics (pricing), protect NPS (comms), and structurally reduce fuel exposure (inventory). Action B/C pricing variants were rejected as primary because they postpone recovery. Campaign lever accepted with critic caveat to narrow audience.',
      tradeoffsAccepted: [
        'Transient conversion softness on checkout during fee alignment.',
        'Warehouse labor overtime during hub restock wave.',
      ],
    },
  };

  validate<ActionPlan>('ActionPlan', plan);
  return plan;
}

export function buildFuelPriceCascadeTimeline(): CascadeTimelineNode[] {
  return [
    {
      id: 'n1',
      agentId: 'ingestion',
      title: 'Cost shock detected',
      summary: 'Classified logistics/supply-chain domain from Punjab fuel narrative.',
      downstreamEffect: 'Feeds causal extraction with +20% fuel vector.',
    },
    {
      id: 'n2',
      agentId: 'insight',
      title: 'Insight synthesis',
      summary: '20% fuel uplift → delivery margin compression → SLA/churn risk pathway.',
      downstreamEffect: 'Three-tier impact ladder queued for planning.',
    },
    {
      id: 'n3',
      agentId: 'impact',
      title: 'Impact cascade',
      summary: 'Primary logistics pricing · Secondary churn guard · Tertiary routing optimization.',
      downstreamEffect: 'Planner cleared for parallel lever synthesis.',
    },
    {
      id: 'n4',
      agentId: 'planner',
      title: 'Parallel action trio',
      summary: 'Pricing zones (+8%), proactive comms blast, inventory reroute solver.',
      downstreamEffect: 'Handoff to adversarial review.',
    },
    {
      id: 'n5',
      agentId: 'critic',
      title: 'Adversarial gate',
      summary: 'Approve pricing + inventory; narrow comms to premium cohort only.',
      downstreamEffect: 'Simulation envelope locked.',
    },
    {
      id: 'n6',
      agentId: 'simulator',
      title: 'Parallel sandbox',
      summary: 'Three mocked mutations execute concurrently across CRM + entity stores.',
      downstreamEffect: 'Outcome projections blended.',
    },
    {
      id: 'n7',
      agentId: 'trace',
      title: 'Outcome projection',
      summary: 'Churn guardrail met · margin recovery curve · net EBITDA trajectory documented.',
    },
  ];
}

/**
 * Deterministic scripted cascade for judges — skips Vertex planner/critic but runs real Simulation + Outcome agents.
 */
export async function runFuelPriceCascadeDemo(
  runId: string,
  input: RunInput,
  emitTrace: EmitTrace,
  durationsMs: Partial<Record<Phase, number>>,
): Promise<{
  ingestion: IngestedContent;
  insight: InsightReport;
  plan: ActionPlan;
  simulation: SimulationResult;
}> {
  const store = getStateStore();
  const tAll = Date.now();
  const rawText = input.rawText.trim() || FUEL_PRICE_CASCADE_PROMPT;

  const ingestion = punjabFuelIngestion(rawText);
  const insight = punjabFuelInsight(ingestion.id);
  let plan = buildFuelPriceCascadePlan(insight.contentId);
  const cascadeTimeline = buildFuelPriceCascadeTimeline();

  const timed = async <T>(phase: Phase, fn: () => Promise<T>): Promise<T> => {
    const t = Date.now();
    try {
      const result = await fn();
      durationsMs[phase] = Date.now() - t;
      return result;
    } catch (err) {
      durationsMs[phase] = Date.now() - t;
      throw err;
    }
  };

  await timed('ingest', async () => {
    await emitTrace({
      runId,
      phase: 'ingest',
      agentId: 'ingestion',
      summary: 'FuelPriceCascade preset — IngestionAgent locked logistics/supply-chain shock narrative.',
      agentStatus: 'completed',
      decision: 'Domain=logistics · Event=cost shock · Region=Punjab',
      confidence: 0.93,
      toolsUsed: ['lang.detect', 'catalog.lookup'],
      level: 'warn',
    });
    await store.mergeDoc(`runs/${runId}`, {
      contentId: ingestion.id,
      ingestion: ingestion as unknown as Record<string, unknown>,
      cascadeTimeline: cascadeTimeline as unknown as Record<string, unknown>[],
      demoScenario: 'FuelPriceCascade',
    });
    return undefined;
  });

  const memoryAgent = new MemoryAgent(emitTrace);
  await memoryAgent.prime(runId, rawText);

  await timed('extract', async () => {
    await emitTrace({
      runId,
      phase: 'extract',
      agentId: 'insight',
      summary:
        'InsightAgent extracted quantitative bridge: +20% fuel → compressed delivery margin → fulfillment delay risk.',
      agentStatus: 'completed',
      decision: 'Anchored vectors on fuel_cost_index Δ+20% vs trailing baseline.',
      confidence: 0.88,
      toolsUsed: ['catalog.lookup'],
      level: 'warn',
    });
    await store.mergeDoc(`runs/${runId}`, {
      insight: insight as unknown as Record<string, unknown>,
      status: 'extracting',
    });

    const impactAgent = new ImpactAgent();
    await impactAgent.run({ runId, insight }, emitTrace);
    impactAgent.handoff();
    await store.mergeDoc(`runs/${runId}`, { status: 'planning' });
    return undefined;
  });

  await timed('plan', async () => {
    await emitTrace({
      runId,
      phase: 'plan',
      agentId: 'planner',
      summary:
        'PlannerAgent emitted three parallel interventions with ranked alternates on pricing lever.',
      agentStatus: 'completed',
      decision: plan.selectionRationale?.reason.slice(0, 280) ?? 'Parallel plan synthesized.',
      confidence: 0.9,
      toolsUsed: ['calendar.windows', 'region.benchmarks'],
      evidence: { actions: plan.actions.map((a) => ({ id: a.id, title: a.title })) },
    });

    await emitTrace({
      runId,
      phase: 'plan',
      agentId: 'critic',
      summary:
        'CriticAgent: APPROVE pricing + inventory; MODIFY comms — limit proactive blast to premium subscribers only.',
      agentStatus: 'completed',
      decision: 'Contain sentiment risk by narrowing notification cohort while preserving SLA transparency.',
      confidence: 0.82,
      toolsUsed: ['catalog.lookup'],
      level: 'info',
    });

    const commIdx = plan.actions.findIndex((a) => a.category === 'comms');
    if (commIdx >= 0) {
      const prev = plan.actions[commIdx]!;
      plan = {
        ...plan,
        actions: plan.actions.map((a, i) =>
          i === commIdx
            ? {
                ...a,
                title: `${a.title} (premium cohort only)`,
                description: `${a.description}\n\n[Critic revision] Restrict proactive blast to premium subscribers to avoid volume backlash.`,
                riskScore: Math.max(0.09, a.riskScore - 0.05),
              }
            : a,
        ),
      };
      validate<ActionPlan>('ActionPlan', plan);
    }

    await store.mergeDoc(`runs/${runId}`, {
      plan: plan as unknown as Record<string, unknown>,
    });

    if (input.requiresApproval) {
      await store.mergeDoc(`runs/${runId}`, { status: 'awaiting_approval' });
      await emitTrace({
        runId,
        phase: 'plan',
        agentId: 'orchestrator',
        agent: 'Orchestrator',
        summary: 'Action plan ready for human review',
        agentStatus: 'awaiting_approval',
        decision:
          'FuelPriceCascade demo paused — awaiting POST /runs/:runId/approve to unlock parallel SimulationAgent.',
        confidence: 0.91,
        toolsUsed: ['trace.append'],
        level: 'warn',
      });
      throw new PipelinePausedForApproval(runId);
    }

    return undefined;
  });

  await store.mergeDoc(`runs/${runId}`, { status: 'simulating' });

  const simulationAgent = new SimulationAgent();
  const simulation = await timed('simulate', async () => {
    await simulationAgent.run({ runId, plan, insight, rawText }, emitTrace);
    return simulationAgent.handoff();
  });

  await store.mergeDoc(`runs/${runId}`, {
    simulation: simulation as unknown as Record<string, unknown>,
  });

  const outcomeAgent = new OutcomeAgent();
  await outcomeAgent.run({ runId, simulation }, emitTrace);
  outcomeAgent.handoff();

  await memoryAgent.persistCompletedRun({
    runId,
    rawText,
    insight,
    plan,
    simulation,
  });

  durationsMs.finalize = Date.now() - tAll;

  return { ingestion, insight, plan, simulation };
}
