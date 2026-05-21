import { v4 as uuid } from 'uuid';
import { getStateStore } from './state-store';
import { logger } from '../utils/logger';
import type { ProposedAction } from '../types/domain';

/**
 * Notifier — generates realistic push and email payloads, persists them as
 * DispatchRecord documents, and returns the generated record so the simulator
 * can attach a summary to its SimulationResult.
 *
 * Content generation is deterministic: it uses string templates seeded by
 * the action's title, target entity, expected delta, and playbook depth.
 * No AI calls happen here — these are intentionally cheap and reproducible.
 */

export interface PushPayload {
  title: string;
  body: string;
  /** App-internal deep link the recipient would land on. */
  deepLink: string;
}

export interface EmailPayload {
  subject: string;
  /** Single-line preview shown in inbox lists ("preheader"). */
  previewText: string;
  recipient: string;
  bodyHtml: string;
}

export interface DispatchRecord {
  dispatchId: string;
  channel: 'push' | 'email';
  runId: string;
  audience: string;
  dispatchedAt: string;
  push?: PushPayload;
  email?: EmailPayload;
  /** Free-form metadata (action id, category, etc.) for traceability. */
  meta?: Record<string, unknown>;
}

class Notifier {
  /**
   * High-level API used by the simulator: builds rich content from an action,
   * persists, and returns the records.
   */
  async dispatchForAction(input: {
    runId: string;
    action: ProposedAction;
  }): Promise<{ push: DispatchRecord; email: DispatchRecord }> {
    const audience = `${input.action.targetEntity.type}:${input.action.targetEntity.value}`;
    const push = await this.push({ runId: input.runId, action: input.action, audience });
    const email = await this.email({ runId: input.runId, action: input.action, audience });
    return { push, email };
  }

  async push(args: {
    runId: string;
    audience: string;
    action: ProposedAction;
  }): Promise<DispatchRecord> {
    const dispatchId = `push_${uuid()}`;
    const payload = this.buildPushPayload(args.action, args.audience);
    const record: DispatchRecord = {
      dispatchId,
      channel: 'push',
      runId: args.runId,
      audience: args.audience,
      dispatchedAt: new Date().toISOString(),
      push: payload,
      meta: {
        actionId: args.action.id,
        category: args.action.category,
        expectedDeltaPct: args.action.expectedDeltaPct,
      },
    };
    await this.persist(record);
    logger.info(
      { runId: args.runId, dispatchId, audience: args.audience },
      'push dispatched',
    );
    return record;
  }

  async email(args: {
    runId: string;
    audience: string;
    action: ProposedAction;
  }): Promise<DispatchRecord> {
    const dispatchId = `email_${uuid()}`;
    const payload = this.buildEmailPayload(args.action, args.audience);
    const record: DispatchRecord = {
      dispatchId,
      channel: 'email',
      runId: args.runId,
      audience: args.audience,
      dispatchedAt: new Date().toISOString(),
      email: payload,
      meta: {
        actionId: args.action.id,
        category: args.action.category,
        expectedDeltaPct: args.action.expectedDeltaPct,
      },
    };
    await this.persist(record);
    logger.info(
      { runId: args.runId, dispatchId, to: payload.recipient },
      'email dispatched',
    );
    return record;
  }

  /**
   * Low-level push entry point used by the MCP `/invoke` endpoint where the
   * caller provides a fully-formed payload instead of a ProposedAction.
   */
  async pushRaw(args: {
    runId?: string;
    audience: string;
    title: string;
    body: string;
    deepLink?: string;
    data?: Record<string, unknown>;
  }): Promise<DispatchRecord> {
    const dispatchId = `push_${uuid()}`;
    const record: DispatchRecord = {
      dispatchId,
      channel: 'push',
      runId: args.runId ?? 'inline',
      audience: args.audience,
      dispatchedAt: new Date().toISOString(),
      push: {
        title: args.title,
        body: args.body,
        deepLink: args.deepLink ?? `app://inline/${dispatchId}`,
      },
      meta: args.data,
    };
    await this.persist(record);
    return record;
  }

  async emailRaw(args: {
    runId?: string;
    to: string;
    subject: string;
    html: string;
    previewText?: string;
  }): Promise<DispatchRecord> {
    const dispatchId = `email_${uuid()}`;
    const record: DispatchRecord = {
      dispatchId,
      channel: 'email',
      runId: args.runId ?? 'inline',
      audience: args.to,
      dispatchedAt: new Date().toISOString(),
      email: {
        subject: args.subject,
        bodyHtml: args.html,
        recipient: args.to,
        previewText: args.previewText ?? args.subject,
      },
    };
    await this.persist(record);
    return record;
  }

  private async persist(record: DispatchRecord): Promise<void> {
    await getStateStore().appendToCollection(
      `runs/${record.runId}/notifications`,
      record.dispatchId,
      record as unknown as Record<string, unknown>,
    );
  }

  // -------------------------------------------------------------------------
  // Content templates
  // -------------------------------------------------------------------------

  private buildPushPayload(action: ProposedAction, audience: string): PushPayload {
    const direction = action.expectedDeltaPct >= 0 ? '+' : '';
    const targetLabel = humanizeTarget(action.targetEntity);
    const title = action.title.length > 60 ? action.title.slice(0, 57) + '…' : action.title;
    const body = `${targetLabel} · ${categoryVerb(action.category)} (${direction}${action.expectedDeltaPct}% projected over ${action.evaluationWindowDays}d). Tap to review and approve.`;
    const deepLink = `app://actions/${action.id}?audience=${encodeURIComponent(audience)}`;
    return { title, body, deepLink };
  }

  private buildEmailPayload(action: ProposedAction, audience: string): EmailPayload {
    const targetLabel = humanizeTarget(action.targetEntity);
    const subject = `[${action.category.toUpperCase()}] ${action.title}`;
    const previewText =
      `${targetLabel}: ${categoryVerb(action.category)}. ` +
      `Projected ${action.expectedDeltaPct}% over ${action.evaluationWindowDays} days. Risk ${(action.riskScore * 100).toFixed(0)}%.`;
    const recipient = `${audience}@notifications.local`;
    const playbookHtml = action.playbook
      .map((s) => `<li>${escapeHtml(s)}</li>`)
      .join('');
    const rollbackHtml = action.rollbackPlan
      .map((s) => `<li>${escapeHtml(s)}</li>`)
      .join('');

    const bodyHtml = `
<!doctype html>
<html><body style="font-family:system-ui,Segoe UI,Inter,Arial,sans-serif; color:#0b1020; max-width:640px; margin:auto; padding:24px;">
  <h2 style="margin:0 0 6px 0;">${escapeHtml(action.title)}</h2>
  <p style="color:#5b6b9c; margin:0 0 18px 0;">${escapeHtml(previewText)}</p>
  <h3 style="margin:18px 0 6px 0;">Why this is being suggested</h3>
  <p>${escapeHtml(action.description)}</p>
  <h3 style="margin:18px 0 6px 0;">Playbook</h3>
  <ol>${playbookHtml}</ol>
  <h3 style="margin:18px 0 6px 0;">Rollback plan</h3>
  <ol>${rollbackHtml}</ol>
  <p style="font-size:12px; color:#8896c2; margin-top:24px;">
    Audience: ${escapeHtml(audience)} · Action id: ${escapeHtml(action.id)}
  </p>
</body></html>`.trim();

    return { subject, previewText, recipient, bodyHtml };
  }
}

const humanizeTarget = (t: ProposedAction['targetEntity']): string => {
  const value = t.value
    .split('-')
    .map((s) => (s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s))
    .join(' ');
  return `${t.type}:${value}`;
};

const categoryVerb = (c: ProposedAction['category']): string => {
  switch (c) {
    case 'pricing':
      return 'Discount campaign launching';
    case 'inventory':
      return 'Inventory rebalance triggered';
    case 'comms':
      return 'Customer comms wave starting';
    case 'marketing':
      return 'Marketing push approved';
    case 'staffing':
      return 'Capacity surge initiated';
    case 'escalation':
      return 'Escalation routed to on-call';
    default:
      return 'Action queued';
  }
};

const escapeHtml = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export const notifier = new Notifier();
