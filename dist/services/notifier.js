"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.notifier = void 0;
const uuid_1 = require("uuid");
const state_store_1 = require("./state-store");
const logger_1 = require("../utils/logger");
class Notifier {
    /**
     * High-level API used by the simulator: builds rich content from an action,
     * persists, and returns the records.
     */
    async dispatchForAction(input) {
        const audience = `${input.action.targetEntity.type}:${input.action.targetEntity.value}`;
        const push = await this.push({ runId: input.runId, action: input.action, audience });
        const email = await this.email({ runId: input.runId, action: input.action, audience });
        return { push, email };
    }
    async push(args) {
        const dispatchId = `push_${(0, uuid_1.v4)()}`;
        const payload = this.buildPushPayload(args.action, args.audience);
        const record = {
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
        logger_1.logger.info({ runId: args.runId, dispatchId, audience: args.audience }, 'push dispatched');
        return record;
    }
    async email(args) {
        const dispatchId = `email_${(0, uuid_1.v4)()}`;
        const payload = this.buildEmailPayload(args.action, args.audience);
        const record = {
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
        logger_1.logger.info({ runId: args.runId, dispatchId, to: payload.recipient }, 'email dispatched');
        return record;
    }
    /**
     * Low-level push entry point used by the MCP `/invoke` endpoint where the
     * caller provides a fully-formed payload instead of a ProposedAction.
     */
    async pushRaw(args) {
        const dispatchId = `push_${(0, uuid_1.v4)()}`;
        const record = {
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
    async emailRaw(args) {
        const dispatchId = `email_${(0, uuid_1.v4)()}`;
        const record = {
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
    async persist(record) {
        await (0, state_store_1.getStateStore)().appendToCollection(`runs/${record.runId}/notifications`, record.dispatchId, record);
    }
    // -------------------------------------------------------------------------
    // Content templates
    // -------------------------------------------------------------------------
    buildPushPayload(action, audience) {
        const direction = action.expectedDeltaPct >= 0 ? '+' : '';
        const targetLabel = humanizeTarget(action.targetEntity);
        const title = action.title.length > 60 ? action.title.slice(0, 57) + '…' : action.title;
        const body = `${targetLabel} · ${categoryVerb(action.category)} (${direction}${action.expectedDeltaPct}% projected over ${action.evaluationWindowDays}d). Tap to review and approve.`;
        const deepLink = `app://actions/${action.id}?audience=${encodeURIComponent(audience)}`;
        return { title, body, deepLink };
    }
    buildEmailPayload(action, audience) {
        const targetLabel = humanizeTarget(action.targetEntity);
        const subject = `[${action.category.toUpperCase()}] ${action.title}`;
        const previewText = `${targetLabel}: ${categoryVerb(action.category)}. ` +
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
const humanizeTarget = (t) => {
    const value = t.value
        .split('-')
        .map((s) => (s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s))
        .join(' ');
    return `${t.type}:${value}`;
};
const categoryVerb = (c) => {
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
const escapeHtml = (s) => s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
exports.notifier = new Notifier();
//# sourceMappingURL=notifier.js.map