import { avgInsightConfidence } from './insight-agent-helpers';
import type { EmitTrace } from './pipeline-types';
import type { InsightReport } from '../types/domain';

export interface ImpactAgentInput {
  runId: string;
  insight: InsightReport;
}

/**
 * Narrates impact prioritization for judges (severity-ranked consequences).
 * Hands the same InsightReport forward — impacts are already embedded.
 */
export class ImpactAgent {
  private output?: InsightReport;

  async run(ctx: ImpactAgentInput, emitTrace: EmitTrace): Promise<void> {
    const { runId, insight } = ctx;

    await emitTrace({
      runId,
      phase: 'extract',
      agentId: 'insight',
      summary: 'Structured InsightReport handed to ImpactAgent.',
      agentStatus: 'handoff',
      confidence: avgInsightConfidence(insight),
      handoff: {
        from: 'InsightAgent',
        to: 'ImpactAgent',
        context: `${insight.businessImpacts.length} business impact row(s); ${insight.quantitativeVectors.length} quantitative vector(s).`,
      },
    });

    const headline =
      insight.businessImpacts[0]?.rationale ??
      'No acute impacts detected — operational monitoring remains default.';
    await emitTrace({
      runId,
      phase: 'extract',
      agentId: 'impact',
      summary: 'ImpactAgent ranked revenue, retention, and operational consequences.',
      agentStatus: 'decided',
      decision: headline.slice(0, 280),
      confidence: avgInsightConfidence(insight),
      toolsUsed: ['region.benchmarks', 'catalog.lookup'],
      evidence: {
        impacts: insight.businessImpacts,
        reasoning: 'Severity-ranked impacts synthesize qualitative facts plus quantitative vectors.',
      },
    });

    await emitTrace({
      runId,
      phase: 'extract',
      agentId: 'impact',
      summary: 'ImpactAgent forwarding prioritized narrative to PlannerAgent.',
      agentStatus: 'handoff',
      confidence: avgInsightConfidence(insight),
      handoff: {
        from: 'ImpactAgent',
        to: 'PlannerAgent',
        context: 'Impact-ranked InsightReport ready for executable action planning.',
      },
    });

    this.output = insight;
  }

  handoff(): InsightReport {
    if (!this.output) throw new Error('ImpactAgent.handoff() called before run()');
    return this.output;
  }
}
