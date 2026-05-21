"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CriticAgent = void 0;
const SEVERITY_RANK = {
    info: 0,
    warn: 1,
    high: 2,
    critical: 3,
};
class CriticAgent {
    async review(ctx, emitTrace) {
        const { runId, insight, plan } = ctx;
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: 'PlannerAgent submitting ActionPlan bundle for adversarial review.',
            agentStatus: 'handoff',
            confidence: 0.82,
            handoff: {
                from: 'PlannerAgent',
                to: 'CriticAgent',
                context: `${plan.actions.length} candidate action(s) with measurable deltas.`,
            },
        });
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'critic',
            summary: `CriticAgent reviewing ${plan.actions.length} proposed actions against impacts + rollback feasibility.`,
            agentStatus: 'started',
            toolsUsed: ['catalog.lookup'],
        });
        const maxImpactSeverity = insight.businessImpacts.length === 0
            ? 'info'
            : insight.businessImpacts.reduce((acc, i) => {
                return SEVERITY_RANK[i.severity] > SEVERITY_RANK[acc] ? i.severity : acc;
            }, insight.businessImpacts[0].severity);
        const revisionsRequested = [];
        const actionFeedback = [];
        for (let idx = 0; idx < plan.actions.length; idx++) {
            const action = plan.actions[idx];
            const fb = this.evaluateAction(action, idx + 1, maxImpactSeverity);
            actionFeedback.push(fb);
            if (fb.verdict === 'modified' || fb.verdict === 'rejected') {
                await emitTrace({
                    runId,
                    phase: 'plan',
                    agentId: 'critic',
                    summary: fb.verdict === 'rejected'
                        ? `CriticAgent: Action #${idx + 1} rejected — ${fb.reason}`
                        : `CriticAgent: Action #${idx + 1} flagged — ${fb.reason}`,
                    agentStatus: 'thinking',
                    decision: fb.suggestion ?? fb.reason,
                    confidence: fb.verdict === 'rejected' ? 0.44 : 0.62,
                    toolsUsed: ['catalog.lookup'],
                    evidence: {
                        actionId: action.id,
                        verdict: fb.verdict,
                        category: action.category,
                    },
                });
            }
            if (fb.suggestion?.toLowerCase().includes('lahore')) {
                revisionsRequested.push('Limit campaign exposure to Lahore-only cohorts.');
            }
            if (fb.verdict === 'modified' &&
                action.category === 'pricing' &&
                action.expectedDeltaPct >= 12) {
                revisionsRequested.push('Re-scope discounted SKU list to highest-elasticity segment before widening promo.');
            }
        }
        const scores = actionFeedback.map((f) => f.confidence);
        const overallConfidence = scores.length === 0
            ? 0.55
            : Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
        const anyRejected = actionFeedback.some((f) => f.verdict === 'rejected');
        const approved = !anyRejected && overallConfidence >= 0.7;
        if (!approved) {
            const headline = anyRejected || overallConfidence < 0.7
                ? 'Requesting revision — tighten targeting + reduce downside variance.'
                : 'Requesting revision — incorporate critic mitigation clauses.';
            await emitTrace({
                runId,
                phase: 'plan',
                agentId: 'critic',
                summary: `CriticAgent: ${headline}`,
                agentStatus: 'decided',
                decision: revisionsRequested.join(' ') || headline,
                confidence: overallConfidence,
                toolsUsed: ['catalog.lookup'],
                evidence: {
                    actionFeedback,
                    reasoning: 'Adversarial pass aligns playbook aggression with detected impact severity and margin safeguards.',
                },
            });
        }
        else {
            await emitTrace({
                runId,
                phase: 'plan',
                agentId: 'critic',
                summary: `CriticAgent approved ${plan.actions.length} action(s) — sandbox execution authorized.`,
                agentStatus: 'decided',
                decision: 'No blocking defects — rollback coverage and feasibility gates satisfied.',
                confidence: overallConfidence,
                toolsUsed: ['catalog.lookup'],
                evidence: {
                    alternativesConsidered: [
                        'Defer rollout pending elasticity study',
                        'Shrink incentive depth by 5 pts across cohort',
                    ],
                    reasoning: 'Discount-heavy plays validated against rollback completeness & systemic feasibility stubs.',
                },
            });
            await emitTrace({
                runId,
                phase: 'plan',
                agentId: 'critic',
                summary: 'Passing baton to SimulationAgent for mock execution.',
                agentStatus: 'handoff',
                confidence: overallConfidence,
                handoff: {
                    from: 'CriticAgent',
                    to: 'SimulationAgent',
                    context: 'Critique-approved ActionPlan with explicit rollback clauses.',
                },
            });
        }
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'critic',
            summary: 'CriticAgent review cycle complete.',
            agentStatus: 'completed',
            confidence: overallConfidence,
            toolsUsed: ['trace.append'],
        });
        return {
            approved,
            overallConfidence,
            actionFeedback,
            revisionsRequested: Array.from(new Set(revisionsRequested)),
        };
    }
    evaluateAction(action, ordinal, worstImpact) {
        // Feasibility / rollback hygiene
        if (action.rollbackPlan.length < 2) {
            return {
                actionId: action.id,
                verdict: 'rejected',
                reason: 'Insufficient rollback granularity (<2 concrete unwind steps).',
                suggestion: 'Add vendor notification + pricing rollback playbook checkpoints.',
                confidence: 0.36,
            };
        }
        // Severity alignment — risky plays under acute incidents need tighter caps
        if (SEVERITY_RANK[worstImpact] >= SEVERITY_RANK.high &&
            action.riskScore > 0.55 &&
            action.expectedDeltaPct > 18) {
            return {
                actionId: action.id,
                verdict: 'modified',
                reason: `High-severity incident context (${worstImpact}) conflicts with aggressive ${action.expectedDeltaPct}% expectation.`,
                suggestion: 'Cap phased rollout to 14d windows with automated KPI kill-switch.',
                confidence: 0.68,
            };
        }
        // Margin erosion heuristic for pricing / promo stacks
        if (action.category === 'pricing' &&
            action.expectedDeltaPct >= 12 &&
            action.riskScore >= 0.28) {
            const erosionPct = Math.min(18, Math.round(action.expectedDeltaPct * (0.45 + action.riskScore * 0.6)));
            return {
                actionId: action.id,
                verdict: 'modified',
                reason: `Discount campaign risks ~${erosionPct}% margin erosion in low-elasticity cohort.`,
                suggestion: action.targetEntity.value.includes('lahore')
                    ? 'Cap headline discount at 12% and monitor intra-week gross margin.'
                    : 'Limit geo-scope (e.g., Lahore-only promo wave) before national rollout.',
                confidence: 0.71,
            };
        }
        // Staffing / ops realism
        if (action.category === 'staffing' && action.expectedDeltaPct > 25) {
            return {
                actionId: action.id,
                verdict: 'modified',
                reason: 'Replica swings beyond demo-change thresholds may violate blast-radius rules.',
                suggestion: 'Split staffing deltas across two incremental rotations.',
                confidence: 0.66,
            };
        }
        return {
            actionId: action.id,
            verdict: 'approved',
            reason: `Action #${ordinal} satisfies feasibility + rollback pairing.`,
            suggestion: null,
            confidence: 0.9,
        };
    }
}
exports.CriticAgent = CriticAgent;
//# sourceMappingURL=critic-agent.js.map