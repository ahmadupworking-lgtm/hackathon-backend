"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const memory_defaults_1 = require("../agents/memory-defaults");
const antigravity_mcp_bridge_1 = require("../mcp/antigravity-mcp-bridge");
const state_store_1 = require("../services/state-store");
describe('antigravity-mcp-bridge — full pipeline', () => {
    beforeEach(() => {
        (0, state_store_1.resetStateStoreForTests)();
        const memPath = path_1.default.join(os_1.default.tmpdir(), `run-memory-${Math.random().toString(36).slice(2)}.json`);
        process.env.MEMORY_STORE_PATH = memPath;
        fs_1.default.writeFileSync(memPath, JSON.stringify(memory_defaults_1.DEMO_MEMORY_RUN_SEEDS));
    });
    it('runs ingest → extract → plan → simulate end-to-end on a sales-drop input', async () => {
        const rawText = `
      Weekly sales report — Lahore region underperforming. Orders dropped 25% this week
      compared to the same period last month. AOV is flat at PKR 2,300. Top SKUs (subscription
      Pro and addon Insights) showing the steepest decline. Customer support tickets up 12%.
    `.trim();
        const { runId, result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({ rawText, sourceHint: 'sales-report' });
        expect(runId).toMatch(/^run_/);
        expect(result.status === 'success' || result.status === 'partial').toBe(true);
        expect(result.ingestion?.sourceType).toBe('sales-report');
        expect(result.insight?.businessImpacts.length ?? 0).toBeGreaterThan(0);
        expect(result.insight?.causalInsights?.length ?? 0).toBeGreaterThan(0);
        expect(result.insight?.businessDomain).toBeDefined();
        expect(result.plan?.actions.length ?? 0).toBeGreaterThan(0);
        expect(result.simulation?.actions.length ?? 0).toBeGreaterThan(0);
        const firstSimulated = result.simulation?.actions[0];
        expect(firstSimulated?.before).toBeDefined();
        expect(firstSimulated?.after).toBeDefined();
        expect(firstSimulated?.diff.length ?? 0).toBeGreaterThan(0);
        expect(firstSimulated?.outcome.confidence).toBeGreaterThan(0);
        expect(firstSimulated?.notifications.length ?? 0).toBe(2);
    });
    it('extracts negative deltas + correct currency + closest-token metric', async () => {
        const { result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Orders dropped 25% this week in Lahore. AOV flat at PKR 2,300.',
        });
        const orders = result.insight?.quantitativeVectors.find((v) => v.metric === 'orders');
        expect(orders?.deltaPct).toBe(-25);
        const aov = result.insight?.quantitativeVectors.find((v) => v.metric === 'aov');
        expect(aov?.value).toBe(2300);
        expect(aov?.unit).toBe('PKR');
    });
    it('plans a regional pricing action targeting Lahore for the hero scenario', async () => {
        const { result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Weekly sales report — Lahore region underperforming. Orders dropped 25% this week. AOV flat at PKR 2,300.',
        });
        const pricingForLahore = result.plan?.actions.find((a) => a.category === 'pricing' && a.targetEntity.value === 'lahore');
        expect(pricingForLahore).toBeDefined();
        expect(pricingForLahore?.title.toLowerCase()).toContain('discount');
    });
    it('produces a plan with at least one action even for benign input', async () => {
        const { result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Things look stable this week. No notable change in metrics.',
        });
        expect(result.plan?.actions.length ?? 0).toBeGreaterThan(0);
    });
    it('records inputKind=dashboard when called with a dashboard payload', async () => {
        const { result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Regional Sales Q2 dashboard. Lahore: orders 7d 320, revenue usd 18400, churn pct 8.2.',
            inputKind: 'dashboard',
            sourceUri: 'Regional Sales Q2',
        });
        expect(result.ingestion?.inputKind).toBe('dashboard');
        expect(result.ingestion?.sourceUri).toBe('Regional Sales Q2');
    });
    it('decorates trace events with the correct agentName per phase', async () => {
        const { runId } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Orders dropped 25% in Lahore.',
        });
        // Pull the persisted events directly from the in-memory store.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getStateStore } = require('../services/state-store');
        const events = await getStateStore().listCollection(`runs/${runId}/events`);
        const names = new Set(events.map((e) => e.agentName));
        expect(names.has('Ingestion Agent')).toBe(true);
        expect(names.has('Memory Agent')).toBe(true);
        expect(names.has('Insight Agent')).toBe(true);
        expect(names.has('Planner Agent')).toBe(true);
        expect(names.has('Simulation Agent')).toBe(true);
    });
    it('writes a CRM record for revenue/retention actions', async () => {
        const { runId, result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Weekly sales report — Lahore region underperforming. Orders dropped 25% this week. AOV flat at PKR 2,300.',
        });
        const pricing = result.plan?.actions.find((a) => a.category === 'pricing');
        expect(pricing).toBeDefined();
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getStateStore } = require('../services/state-store');
        const records = await getStateStore().listCollection(`runs/${runId}/crm`);
        expect(records.length).toBeGreaterThan(0);
        const r = records[0];
        expect(r.sheetName).toBe('CampaignsLedger');
        expect(r.fields.action_id).toBe(pricing?.id);
        expect(r.fields.discount_applied).toBe(true);
        expect(r.fields.campaign_code).toMatch(/^CAMP-/);
    });
    it('treats rent / fuel inflation as supply-chain pressure — pricing + comms + CRM', async () => {
        const { runId, result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'rents in Islamabad increased by 76% and food items rates are also increased by 54% due to fuel prices and on-going matters of war',
        });
        const bogusGrowth = result.insight?.businessImpacts.some((i) => i.area === 'growth' && /positive momentum/i.test(i.rationale));
        expect(bogusGrowth).toBe(false);
        const supply = result.insight?.businessImpacts.find((i) => i.area === 'supply-chain');
        expect(supply).toBeDefined();
        expect(['warn', 'high', 'critical']).toContain(supply.severity);
        const pricing = result.plan?.actions.find((a) => a.category === 'pricing');
        const comms = result.plan?.actions.find((a) => a.category === 'comms');
        expect(pricing).toBeDefined();
        expect(comms).toBeDefined();
        expect(pricing.expectedDeltaPct).toBeGreaterThan(0);
        const firstSim = result.simulation?.actions[0];
        expect(firstSim?.outcome.projectedDeltaPct ?? 0).not.toBe(0);
        expect((firstSim?.diff.length ?? 0) > 0).toBe(true);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getStateStore } = require('../services/state-store');
        const records = await getStateStore().listCollection(`runs/${runId}/crm`);
        expect(records.length).toBeGreaterThanOrEqual(2);
    });
    it('emits rich push + email notification payloads for simulated actions', async () => {
        const { result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Weekly sales report — Lahore region underperforming. Orders dropped 25% this week.',
        });
        const sim = result.simulation?.actions[0];
        const push = sim?.notifications.find((n) => n.channel === 'push');
        const email = sim?.notifications.find((n) => n.channel === 'email');
        expect(push?.push?.title).toBeTruthy();
        expect(push?.push?.body).toBeTruthy();
        expect(push?.push?.deepLink).toMatch(/^app:\/\/actions\//);
        expect(email?.email?.subject).toBeTruthy();
        expect(email?.email?.bodyHtml).toContain('<h2');
        expect(email?.email?.recipient).toContain('@notifications.local');
    });
    it('MemoryAgent emits precedent retrieval trace + causal insights reference regional hypotheses', async () => {
        const { runId, result } = await antigravity_mcp_bridge_1.mcpBridge.runPipeline({
            rawText: 'Weekly sales report — Lahore region underperforming. Orders dropped 25% this week while Karachi stays flat.',
        });
        expect(result.insight?.causalInsights?.length ?? 0).toBeGreaterThan(0);
        expect(result.insight?.historicalPrecedentsUsed?.length ?? 0).toBeGreaterThan(0);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getStateStore } = require('../services/state-store');
        const events = await getStateStore().listCollection(`runs/${runId}/events`);
        const memoryEvt = events.find((e) => e.agentId === 'memory');
        expect(memoryEvt?.summary ?? '').toContain('MemoryAgent retrieved');
    });
});
describe('antigravity-mcp-bridge — MCP invokeTool stubs', () => {
    it('catalog.lookup returns a deterministic match envelope', async () => {
        const out = (await antigravity_mcp_bridge_1.mcpBridge.invokeTool('catalog.lookup', {
            entityType: 'region',
            query: 'Lahore',
        }));
        expect(out.matches.length).toBe(1);
        const match = out.matches[0];
        expect(match.name).toBe('Lahore');
        expect(match.id).toContain('region');
        expect(match.metadata?.stub).toBe(true);
    });
    it('region.benchmarks returns metric placeholders for any slug', async () => {
        const out = (await antigravity_mcp_bridge_1.mcpBridge.invokeTool('region.benchmarks', {
            regionSlug: 'lahore',
            windowDays: 30,
        }));
        expect(out.regionSlug).toBe('lahore');
        expect(typeof out.metrics.orders_avg_30d).toBe('number');
        expect(typeof out.metrics.aov_usd).toBe('number');
    });
    it('calendar.windows returns scored ISO windows', async () => {
        const out = (await antigravity_mcp_bridge_1.mcpBridge.invokeTool('calendar.windows', {
            regionSlug: 'lahore',
            durationDays: 14,
        }));
        expect(out.regionSlug).toBe('lahore');
        expect(out.windows.length).toBeGreaterThanOrEqual(2);
        const firstWindow = out.windows[0];
        expect(firstWindow.score).toBeGreaterThan(0);
        expect(Date.parse(firstWindow.startsAt)).not.toBeNaN();
        expect(Date.parse(firstWindow.endsAt)).not.toBeNaN();
    });
    it('rejects unknown MCP tools', async () => {
        await expect(antigravity_mcp_bridge_1.mcpBridge.invokeTool('no.such.tool', {})).rejects.toThrow();
    });
});
//# sourceMappingURL=pipeline.test.js.map