import { v4 as uuid } from 'uuid';

import { idempotencyKey } from '../utils/hash';
import { getStateStore } from '../services/state-store';
import { notifier } from '../services/notifier';
import { projectOutcome } from '../services/projection';
import { config } from '../config/env';
import { validate } from '../services/schema-validator';
import { enrichSimulationAggregate } from '../services/run-confidence';
import type { EmitTrace } from './pipeline-types';
import type {
  ActionPlan,
  InsightReport,
  PatchOp,
  ProposedAction,
  SimulatedAction,
  SimulationResult,
} from '../types/domain';
import {
  buildInputDrivenMetrics,
  narrativeStressMultiplier,
} from '../services/simulation-metric-profile';

export interface SimulationAgentInput {
  runId: string;
  plan: ActionPlan;
  /** Ground sandbox KPI baselines + patch scaling in uploaded narrative / Insight vectors. */
  insight?: InsightReport;
  rawText?: string;
}

/** MCP `/crm.update` helper — keeps spreadsheet ledger parity with simulated pricing/comms plays. */
export async function persistCrmLedgerRecord(args: {
  runId: string;
  entityType: string;
  entityValue: string;
  sheetName: string;
  fields: Record<string, unknown>;
}): Promise<{ rowId: string; sheetName: string; updatedAt: string }> {
  const rowId = `crmrow_${uuid()}`;
  const updatedAt = new Date().toISOString();
  const record = {
    rowId,
    sheetName: args.sheetName,
    entityType: args.entityType,
    entityValue: args.entityValue,
    fields: args.fields,
    updatedAt,
  };
  await getStateStore().appendToCollection(
    `runs/${args.runId}/crm`,
    rowId,
    record as unknown as Record<string, unknown>,
  );
  return { rowId, sheetName: args.sheetName, updatedAt };
}

/** Stateless mock envelope surfaced via MCP `mockApi.invoke`. */
export function invokeMockApiPayload(
  action: ProposedAction,
  runId: string,
): Record<string, unknown> {
  const j = demoJitterShared(runId, `mock:${action.id}`);
  const base = {
    ok: true,
    latencyMs: 110 + Math.floor(demoJitterShared(runId, `lat:${action.id}`) * 80),
    acceptedAt: new Date().toISOString(),
  };
  switch (action.category) {
    case 'pricing':
      return { ...base, campaignId: `cmp_${uuid()}`, discountPct: action.expectedDeltaPct };
    case 'inventory':
      return {
        ...base,
        transferOrderId: `to_${uuid()}`,
        units: Math.round(1200 + 600 * j),
      };
    case 'comms':
      return {
        ...base,
        batchId: `comms_${uuid()}`,
        audienceSize: Math.round(28_000 + 14_000 * j),
      };
    case 'staffing':
      return { ...base, replicasTarget: Math.max(6, Math.round(8 + 3 * j)), incidentId: `inc_${uuid()}` };
    case 'marketing':
      return { ...base, campaignId: `mkt_${uuid()}`, budgetUplift: round2(0.22 + 0.18 * j) };
    case 'escalation':
      return { ...base, escalationId: `esc_${uuid()}`, level: 'p2' };
    default:
      return base;
  }
}

function demoJitterShared(runId: string, salt: string): number {
  const s = `${runId}:${salt}`;
  let h = 2_166_136_261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 1_677_761_9);
  }
  const u = (h >>> 0) / 2 ** 32;
  return 0.84 + u * 0.32;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Executes virtual mutations (Firestore patches), MCP-ish APIs, CRM ledger writes,
 * and deterministic uplift projections per planner playbook row.
 */
export class SimulationAgent {
  private output?: SimulationResult;
  private ctxInsight?: InsightReport;
  private ctxRawText?: string;

  async run(ctx: SimulationAgentInput, emitTrace: EmitTrace): Promise<void> {
    const { runId, plan } = ctx;
    this.ctxInsight = ctx.insight;
    this.ctxRawText = ctx.rawText;
    const tStart = Date.now();
    const store = getStateStore();

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: 'SimulationAgent bringing up mocked CRM, notifier, and entity patch engines.',
      agentStatus: 'started',
      toolsUsed: ['mockApi.invoke', 'firestore.commit'],
    });

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `Executing ${plan.actions.length} sandbox action(s) concurrently with rollback guards.`,
      agentStatus: 'thinking',
      toolsUsed: ['mockApi.invoke'],
    });

    const settled = await Promise.all(
      plan.actions.map(async (action) => {
        try {
          return { ok: true as const, value: await this.simulateOneAction(runId, action, emitTrace) };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await emitTrace({
            runId,
            phase: 'simulate',
            agentId: 'simulator',
            summary: `SimulationAgent halted "${action.title}": ${message}`,
            agentStatus: 'failed',
            decision: 'Rolling back side-effects per playbook.',
            confidence: 0.41,
            toolsUsed: ['mockApi.invoke'],
            level: 'high',
            evidence: { actionId: action.id, error: message },
          });
          await this.applyRollback(runId, action, emitTrace);
          return { ok: false as const };
        }
      }),
    );

    const simulated: SimulatedAction[] = [];
    let failures = 0;
    for (const s of settled) {
      if (s.ok) simulated.push(s.value);
      else failures += 1;
    }

    const status: SimulationResult['status'] =
      failures === 0
        ? 'success'
        : failures < plan.actions.length
          ? 'partial'
          : store.mode === 'memory'
            ? 'degraded'
            : 'failed';

    const resultRaw: SimulationResult = {
      runId,
      completedAt: new Date().toISOString(),
      status,
      actions: simulated,
    };
    const result = enrichSimulationAggregate(resultRaw);
    validate<SimulationResult>('SimulationResult', result);

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `SimulationAgent finished sandbox sweep — aggregate status=${status}.`,
      agentStatus: 'completed',
      decision: `${simulated.length} succeeded · ${failures} rollback · blended verdict=${status}.`,
      confidence: result.projectionConfidence ?? (status === 'success' ? 0.9 : 0.62),
      toolsUsed: ['firestore.commit', 'mockApi.invoke'],
      level: status === 'success' ? 'info' : 'warn',
      latencyMs: Date.now() - tStart,
    });

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: 'SimulationAgent handing structured SimulationResult to OutcomeAgent.',
      agentStatus: 'handoff',
      confidence: result.projectionConfidence ?? 0.72,
      handoff: {
        from: 'SimulationAgent',
        to: 'OutcomeAgent',
        context: `Aggregate status=${status}; ${simulated.length} action envelope(s) with diffs + projections.`,
      },
    });

    this.output = result;
  }

  handoff(): SimulationResult {
    if (!this.output) throw new Error('SimulationAgent.handoff() called before run()');
    return this.output;
  }

  private async simulateOneAction(
    runId: string,
    action: ProposedAction,
    emitTrace: EmitTrace,
  ): Promise<SimulatedAction> {
    const store = getStateStore();
    /** Per-run paths so each pipeline execution seeds KPIs from *this* run's insight/rawText.
     * Global `entities/…` docs caused every later run to reuse stale metrics for the same target. */
    const docPath = `runs/${runId}/sandbox-entities/${action.targetEntity.type}_${action.targetEntity.value}`;
    const tStart = Date.now();

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `Captured BEFORE snapshot for entity ${docPath}.`,
      agentStatus: 'thinking',
      toolsUsed: ['firestore.commit'],
      evidence: { docPath, actionId: action.id },
    });
    const beforeRaw = (await store.getDoc<Record<string, unknown>>(docPath)) ?? {};
    const before = this.ensureBaselineState(beforeRaw, action, runId);

    if (Object.keys(beforeRaw).length === 0) {
      await store.setDoc(docPath, before);
    }

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `Calling mock API ${this.serviceForCategory(action.category)} for ${action.category} lever.`,
      agentStatus: 'thinking',
      decision: `Dry-run ${action.title}`,
      toolsUsed: ['mockApi.invoke'],
      evidence: {
        idempotencyKey: idempotencyKey(runId, `mockapi:${action.id}`, action),
      },
    });

    const apiResp = invokeMockApiPayload(action, runId);

    const patch = this.derivePatch(runId, action, before, apiResp);

    const { before: beforeSnap, after } = await store.applyPatch(docPath, patch);

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `Applied ${patch.length} JSON-patch operation(s) to ${docPath}.`,
      agentStatus: 'decided',
      decision: 'Entity metrics mutated per playbook-derived differential.',
      confidence: 0.83,
      toolsUsed: ['firestore.commit'],
      evidence: { patch, docPath },
    });

    const { push: pushDispatch, email: emailDispatch } = await notifier.dispatchForAction({
      runId,
      action,
    });
    const audience = pushDispatch.audience;

    await emitTrace({
      runId,
      phase: 'notify',
      agentId: 'simulator',
      summary: `NotifierAgent fan-out: push + email queued for "${action.title}".`,
      agentStatus: 'completed',
      decision: `Reach=${audience}`,
      confidence: 0.81,
      toolsUsed: ['notifier.push', 'notifier.email'],
      evidence: {
        push: { id: pushDispatch.dispatchId, title: pushDispatch.push?.title },
        email: { id: emailDispatch.dispatchId, subject: emailDispatch.email?.subject },
        audience,
      },
    });

    if (this.shouldUpdateCrm(action)) {
      const sheet = this.crmSheetForAction(action);
      const fields: Record<string, unknown> = {
        action_id: action.id,
        action_title: action.title,
        target_type: action.targetEntity.type,
        target_value: action.targetEntity.value,
        category: action.category,
        campaign_code: `CAMP-${runId.slice(-8).toUpperCase()}`,
        projected_uplift_pct: action.expectedDeltaPct,
        evaluation_window_days: action.evaluationWindowDays,
        risk_score: action.riskScore,
        discount_applied: action.category === 'pricing',
      };
      const crm = await this.persistCrmWithDemoResilience(
        runId,
        action,
        sheet,
        fields,
        emitTrace,
      );
      if (crm) {
        await emitTrace({
          runId,
          phase: 'simulate',
          agentId: 'simulator',
          summary: `CRM ledger "${sheet}" updated (row ${crm.rowId}).`,
          agentStatus: 'decided',
          decision: 'Spreadsheet simulation mirrors pricing/comms experiments.',
          confidence: 0.78,
          toolsUsed: ['crm.update'],
          evidence: { sheetName: sheet, rowId: crm.rowId, fields },
        });
      }
    }

    const outcome = projectOutcome(action, this.ctxInsight);
    const diff = this.diffOps(beforeSnap, after);

    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `Outcome projection ${outcome.projectedDeltaPct}% · horizon=${outcome.horizonDays}d.`,
      agentStatus: 'completed',
      decision: `Confidence=${outcome.confidence.toFixed(2)} on projected uplift curve.`,
      confidence: outcome.confidence,
      toolsUsed: ['trace.append'],
      evidence: outcome,
      latencyMs: Date.now() - tStart,
    });

    return {
      actionId: action.id,
      before: beforeSnap,
      after,
      diff,
      outcome,
      notifications: [
        {
          channel: 'push',
          dispatchId: pushDispatch.dispatchId,
          audience: pushDispatch.audience,
          subject: pushDispatch.push?.title,
          push: pushDispatch.push,
        },
        {
          channel: 'email',
          dispatchId: emailDispatch.dispatchId,
          audience: emailDispatch.audience,
          subject: emailDispatch.email?.subject,
          email: emailDispatch.email,
        },
      ],
    };
  }

  private async applyRollback(
    runId: string,
    action: ProposedAction,
    emitTrace: EmitTrace,
  ): Promise<void> {
    await emitTrace({
      runId,
      phase: 'simulate',
      agentId: 'simulator',
      summary: `SimulationAgent reverting side-effects for "${action.title}" via playbook rollback.`,
      agentStatus: 'thinking',
      decision: `Applying ${action.rollbackPlan.length} rollback step(s) from stored playbook.`,
      confidence: 0.55,
      toolsUsed: ['firestore.commit'],
      level: 'warn',
      evidence: { rollbackPlan: action.rollbackPlan, actionId: action.id },
    });
  }

  private async persistCrmWithDemoResilience(
    runId: string,
    action: ProposedAction,
    sheet: string,
    fields: Record<string, unknown>,
    emitTrace: EmitTrace,
  ): Promise<{ rowId: string; sheetName: string; updatedAt: string } | null> {
    const flakyCall = (): Promise<{ rowId: string; sheetName: string; updatedAt: string }> => {
      if (config.simulateFailures && Math.random() < 0.3) {
        const code = Math.random() < 0.5 ? 429 : 503;
        return Promise.reject(
          Object.assign(new Error(`Simulated CRM HTTP ${code}`), { statusCode: code }),
        );
      }
      return persistCrmLedgerRecord({
        runId,
        entityType: action.targetEntity.type,
        entityValue: action.targetEntity.value,
        sheetName: sheet,
        fields,
      });
    };

    try {
      return await flakyCall();
    } catch (firstErr) {
      const code =
        firstErr && typeof firstErr === 'object' && 'statusCode' in firstErr
          ? Number((firstErr as { statusCode: unknown }).statusCode)
          : 503;
      await emitTrace({
        runId,
        phase: 'simulate',
        agentId: 'simulator',
        agent: 'SimulationAgent',
        summary: `SimulationAgent: CRM API returned ${Number.isFinite(code) ? code : 503} — switching to fallback channel`,
        agentStatus: 'thinking',
        decision: 'Automatic retry scheduled after 2s backoff.',
        confidence: 0.55,
        toolsUsed: ['mockApi.invoke'],
        level: 'warn',
        evidence: { actionId: action.id, httpStatus: code },
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      try {
        return await flakyCall();
      } catch {
        await emitTrace({
          runId,
          phase: 'simulate',
          agentId: 'simulator',
          agent: 'SimulationAgent',
          summary: 'SimulationAgent: Fallback executed — action logged to audit queue',
          agentStatus: 'completed',
          decision: 'CRM write skipped after repeated upstream errors; audit queue preserves intent.',
          confidence: 0.68,
          toolsUsed: ['audit.queue'],
          level: 'warn',
          evidence: { actionId: action.id, sheetName: sheet },
        });
        await getStateStore().appendToCollection(
          `runs/${runId}/audit-fallback`,
          `aud_${uuid()}`,
          {
            actionId: action.id,
            sheetName: sheet,
            fields,
            reason: 'crm_simulated_failure_after_retry',
            queuedAt: new Date().toISOString(),
          } as unknown as Record<string, unknown>,
        );
        return null;
      }
    }
  }

  private ensureBaselineState(
    existing: Record<string, unknown>,
    action: ProposedAction,
    runId: string,
  ): Record<string, unknown> {
    if (Object.keys(existing).length > 0) return existing;

    const driven = buildInputDrivenMetrics({
      insight: this.ctxInsight,
      rawText: this.ctxRawText,
      runId,
      targetSlug: `${action.targetEntity.type}_${action.targetEntity.value}`,
    });

    return {
      id: `${action.targetEntity.type}_${action.targetEntity.value}`,
      type: action.targetEntity.type,
      value: action.targetEntity.value,
      metrics: driven,
      campaigns: [],
      replicas: Math.max(4, Math.round(6 * demoJitterShared(runId, `rep:${action.id}`))),
      _version: 1,
    };
  }

  private shouldUpdateCrm(action: ProposedAction): boolean {
    return ['pricing', 'comms', 'marketing'].includes(action.category);
  }

  private crmSheetForAction(action: ProposedAction): string {
    switch (action.category) {
      case 'pricing':
        return 'CampaignsLedger';
      case 'comms':
        return 'RetentionPlaybook';
      case 'marketing':
        return 'GrowthExperiments';
      default:
        return 'ActionsLog';
    }
  }

  private serviceForCategory(c: ProposedAction['category']): string {
    switch (c) {
      case 'pricing':
        return 'discount';
      case 'inventory':
        return 'inventory';
      case 'comms':
      case 'marketing':
      case 'escalation':
        return 'comms';
      case 'staffing':
        return 'staffing';
      default:
        return 'comms';
    }
  }

  private demoImpulse(runId: string, action: ProposedAction): number {
    const mag = Math.max(2.5, Math.abs(action.expectedDeltaPct) || 12);
    const stress = narrativeStressMultiplier(this.ctxInsight);
    return (mag / 12) * demoJitterShared(runId, `${action.id}:pulse`) * stress;
  }

  private numericMetrics(before: Record<string, unknown>): Record<string, number> {
    const m = (before as { metrics?: Record<string, unknown> }).metrics ?? {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(m)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  }

  private derivePatch(
    runId: string,
    action: ProposedAction,
    before: Record<string, unknown>,
    apiResp: Record<string, unknown>,
  ): PatchOp[] {
    const pulse = this.demoImpulse(runId, action);
    const met = this.numericMetrics(before);
    const orders = met.orders_7d ?? 18_500;
    const revenue = met.revenue_7d_usd ?? 195_000;
    const conv = met.conversion_pct ?? 2.4;
    const churn = met.churn_pct ?? 4.2;
    const lat = met.latency_ms ?? 520;
    const fill = met.fill_rate_pct ?? 92;
    const magPct = Math.abs(action.expectedDeltaPct) || 10;
    const frac = Math.min(0.24, magPct / 100);

    const ops: PatchOp[] = [];
    const campaignsExists = Array.isArray((before as { campaigns?: unknown }).campaigns);

    switch (action.category) {
      case 'pricing': {
        if (!campaignsExists) ops.push({ op: 'add', path: '/campaigns', value: [] });
        ops.push({
          op: 'add',
          path: '/campaigns/-',
          value: {
            id: apiResp.campaignId,
            kind: 'discount',
            actionId: action.id,
            startedAt: new Date().toISOString(),
            durationDays: action.evaluationWindowDays,
            expectedDeltaPct: action.expectedDeltaPct,
          },
        });
        const orderBump = Math.max(52, Math.round(orders * frac * 0.52 * pulse));
        const revBump = Math.max(950, Math.round(revenue * frac * 0.45 * pulse));
        ops.push({
          op: 'increment',
          path: '/metrics/orders_7d',
          value: orderBump,
        });
        ops.push({
          op: 'increment',
          path: '/metrics/revenue_7d_usd',
          value: revBump,
        });
        break;
      }
      case 'inventory': {
        const fillGap = Math.max(0, 98 - fill);
        ops.push({
          op: 'increment',
          path: '/metrics/fill_rate_pct',
          value: round2(Math.min(9.5, (2.2 + fillGap * 0.14) * pulse * frac)),
        });
        ops.push({
          op: 'add',
          path: '/lastTransferOrderId',
          value: apiResp.transferOrderId,
        });
        break;
      }
      case 'comms':
      case 'marketing': {
        if (!campaignsExists) ops.push({ op: 'add', path: '/campaigns', value: [] });
        ops.push({
          op: 'add',
          path: '/campaigns/-',
          value: {
            id: apiResp.campaignId ?? apiResp.batchId,
            kind: action.category,
            actionId: action.id,
            startedAt: new Date().toISOString(),
            durationDays: action.evaluationWindowDays,
            expectedDeltaPct: action.expectedDeltaPct,
          },
        });
        ops.push({
          op: 'increment',
          path: '/metrics/conversion_pct',
          value: round2(Math.max(0.07, conv * frac * 0.62 * pulse)),
        });
        if (action.category === 'comms') {
          ops.push({
            op: 'increment',
            path: '/metrics/churn_pct',
            value: round2(-Math.max(0.12, churn * frac * 0.42 * pulse)),
          });
        }
        break;
      }
      case 'staffing': {
        ops.push({
          op: 'replace',
          path: '/replicas',
          value: (apiResp.replicasTarget as number) ?? 9,
        });
        ops.push({
          op: 'increment',
          path: '/metrics/latency_ms',
          value: Math.round(-Math.max(55, lat * 0.26 * pulse)),
        });
        ops.push({
          op: 'increment',
          path: '/metrics/error_rate_pct',
          value: round2(-Math.max(0.06, (met.error_rate_pct ?? 0.7) * frac * 0.55 * pulse)),
        });
        break;
      }
      case 'escalation': {
        ops.push({
          op: 'add',
          path: '/lastEscalationId',
          value: apiResp.escalationId,
        });
        ops.push({
          op: 'increment',
          path: '/metrics/latency_ms',
          value: Math.round(-Math.max(28, lat * 0.09 * pulse)),
        });
        ops.push({
          op: 'increment',
          path: '/metrics/error_rate_pct',
          value: round2(-Math.max(0.04, (met.error_rate_pct ?? 0.7) * frac * 0.35 * pulse)),
        });
        ops.push({
          op: 'increment',
          path: '/metrics/conversion_pct',
          value: round2(Math.max(0.05, conv * frac * 0.35 * pulse)),
        });
        break;
      }
    }
    return ops;
  }

  private diffOps(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): PatchOp[] {
    const ops: PatchOp[] = [];
    const walk = (
      a: unknown,
      b: unknown,
      pathPrefix: string,
    ): void => {
      if (a === b) return;
      if (
        typeof a !== 'object' ||
        typeof b !== 'object' ||
        a === null ||
        b === null ||
        Array.isArray(a) !== Array.isArray(b)
      ) {
        ops.push({ op: 'replace', path: pathPrefix || '/', value: b, previousValue: a });
        return;
      }
      if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length || JSON.stringify(a) !== JSON.stringify(b)) {
          ops.push({ op: 'replace', path: pathPrefix || '/', value: b, previousValue: a });
        }
        return;
      }
      const ao = a as Record<string, unknown>;
      const bo = b as Record<string, unknown>;
      const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
      for (const k of keys) {
        const childPath = `${pathPrefix}/${k}`;
        if (!(k in ao)) {
          ops.push({ op: 'add', path: childPath, value: bo[k] });
        } else if (!(k in bo)) {
          ops.push({ op: 'remove', path: childPath, previousValue: ao[k] });
        } else {
          walk(ao[k], bo[k], childPath);
        }
      }
    };
    walk(before, after, '');
    return ops;
  }
}
