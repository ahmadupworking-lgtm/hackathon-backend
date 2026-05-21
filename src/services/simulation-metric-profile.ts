import type { InsightReport, QuantitativeVector } from '../types/domain';

/** Canonical keys persisted on simulated entity `metrics` maps (Flutter dashboard). */
export type SimulationEntityMetrics = Record<string, number>;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Rough FX stubs so PKR/EUR amounts land on same USD-shaped scale as legacy demos. */
export function toUsdRough(amount: number, unit: string): number {
  const u = unit.toUpperCase().replace(/\./g, '');
  if (u === 'PKR' || u === 'RS') return amount / 285;
  if (u === 'EUR') return amount * 1.08;
  if (u === 'GBP') return amount * 1.27;
  return amount;
}

interface ParsedDashboard {
  orders?: number;
  revenueUsd?: number;
  churnPct?: number;
}

/**
 * Pull explicit KPI rows from pasted dashboard JSON (`metrics[]` with orders_7d, revenue_*, churn_pct).
 */
export function parseStructuredDashboard(rawText: string | undefined): ParsedDashboard {
  if (!rawText?.trim()) return {};
  const t = rawText.trim();
  if (!t.startsWith('{')) return {};
  try {
    const j = JSON.parse(t) as Record<string, unknown>;
    const metrics = j.metrics ?? (j.dashboard as Record<string, unknown> | undefined)?.metrics;
    if (!Array.isArray(metrics) || metrics.length === 0) return {};

    let orders = 0;
    let revenueUsd = 0;
    const churnSamples: number[] = [];

    for (const row of metrics) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const o = r.orders_7d ?? r.orders ?? r.order_volume;
      if (typeof o === 'number' && Number.isFinite(o)) orders += o;

      const rev =
        r.revenue_usd ??
        r.revenueUsd ??
        r.revenue_7d_usd ??
        r.revenue ??
        r.sales_usd;
      if (typeof rev === 'number' && Number.isFinite(rev)) {
        revenueUsd += toUsdRough(rev, 'USD');
      }

      const churn = r.churn_pct ?? r.churn ?? r.churnPct;
      if (typeof churn === 'number' && Number.isFinite(churn)) churnSamples.push(churn);
    }

    const churnPct =
      churnSamples.length > 0 ? churnSamples.reduce((a, b) => a + b, 0) / churnSamples.length : undefined;

    const out: ParsedDashboard = {};
    if (orders > 0) out.orders = Math.round(orders);
    if (revenueUsd > 0) out.revenueUsd = Math.round(revenueUsd);
    if (churnPct !== undefined) out.churnPct = round2(churnPct);
    return out;
  } catch {
    return {};
  }
}

interface VectorSignals {
  ordersDeltaPct?: number;
  churnLevelPct?: number;
  conversionLevelPct?: number;
  revenueUsdSum?: number;
  latencyMs?: number;
  /** Average absolute %-movement for stress scaling */
  stressPct?: number;
}

function ingestVectors(vectors: QuantitativeVector[]): VectorSignals {
  const sig: VectorSignals = {};
  const stressSamples: number[] = [];

  for (const v of vectors) {
    const m = v.metric.toLowerCase();
    const pctMove =
      typeof v.deltaPct === 'number'
        ? v.deltaPct
        : v.unit === '%'
          ? v.value
          : undefined;
    if (typeof pctMove === 'number' && Number.isFinite(pctMove)) {
      stressSamples.push(Math.abs(pctMove));
    }

    if (m.includes('order') && typeof pctMove === 'number') {
      sig.ordersDeltaPct = pctMove;
    }
    if (m.includes('churn') && v.unit === '%') {
      sig.churnLevelPct = Math.abs(v.value);
    }
    if ((m.includes('conversion') || m.includes('convert')) && v.unit === '%') {
      sig.conversionLevelPct = Math.abs(v.value);
    }
    if (
      m.includes('revenue') ||
      m.includes('sales') ||
      m.includes('gmv') ||
      m.includes('aov') ||
      ['USD', 'PKR', 'EUR', 'GBP'].includes(v.unit.toUpperCase())
    ) {
      const usd = toUsdRough(v.value, v.unit);
      if (Number.isFinite(usd)) {
        sig.revenueUsdSum = (sig.revenueUsdSum ?? 0) + usd;
      }
    }
    if (m.includes('latency') && v.unit !== '%') {
      sig.latencyMs = Math.abs(v.value);
    }
  }

  if (stressSamples.length) {
    sig.stressPct = stressSamples.reduce((a, b) => a + b, 0) / stressSamples.length;
  }
  return sig;
}

/** Loose regex when vectors omitted but narrative cites absolute order counts. */
function parseAbsoluteOrdersSnippet(rawText: string | undefined): number | undefined {
  if (!rawText) return undefined;
  const m = rawText.match(/\b(\d{1,3}(?:,\d{3})+|\d{3,})\s+orders\b/i);
  if (!m) return undefined;
  const n = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function demoJitter(runId: string, salt: string): number {
  const s = `${runId}:${salt}`;
  let h = 2_166_136_261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 1_677_761_9);
  }
  const u = (h >>> 0) / 2 ** 32;
  return 0.88 + u * 0.26;
}

function narrativeFingerprint(rawText: string | undefined, contentId: string | undefined): string {
  const base = `${contentId ?? ''}|${rawText?.trim().slice(0, 600) ?? ''}`;
  let h = 2_166_136_261;
  for (let i = 0; i < base.length; i++) {
    h ^= base.charCodeAt(i);
    h = Math.imul(h, 1_677_761_9);
  }
  return String(h >>> 0);
}

/**
 * Builds entity `metrics` snapshot grounded in Insight quantitative vectors + structured dashboard JSON,
 * with jittered anchors only where the narrative is silent.
 */
export function buildInputDrivenMetrics(args: {
  insight?: InsightReport;
  rawText?: string;
  runId: string;
  targetSlug: string;
}): SimulationEntityMetrics {
  const j = demoJitter(
    args.runId,
    `idem:${args.targetSlug}:${narrativeFingerprint(args.rawText, args.insight?.contentId)}`,
  );
  const dash = parseStructuredDashboard(args.rawText);
  const sig = ingestVectors(args.insight?.quantitativeVectors ?? []);

  const ORDER_ANCHOR = 18_500;
  const REV_ANCHOR_USD = 195_000;

  let orders =
    dash.orders ??
    parseAbsoluteOrdersSnippet(args.rawText) ??
    (typeof sig.ordersDeltaPct === 'number'
      ? Math.round(ORDER_ANCHOR * j * (1 + sig.ordersDeltaPct / 100))
      : Math.round(ORDER_ANCHOR * j));

  let revenueUsd =
    dash.revenueUsd ??
    (sig.revenueUsdSum !== undefined && sig.revenueUsdSum > 0
      ? Math.round(sig.revenueUsdSum * j)
      : Math.round(orders * (REV_ANCHOR_USD / ORDER_ANCHOR) * j));

  let churnPct =
    dash.churnPct ??
    (sig.churnLevelPct !== undefined ? round2(sig.churnLevelPct * j) : round2(4.2 * (2 - j)));

  let conversionPct =
    sig.conversionLevelPct !== undefined
      ? round2(clamp(sig.conversionLevelPct * j, 0.3, 14))
      : round2(clamp(2.4 * j, 0.8, 6));

  let latencyMs =
    sig.latencyMs !== undefined
      ? Math.round(clamp(sig.latencyMs * j, 120, 4800))
      : Math.round(520 + 220 * (1.1 - j));

  const fillRatePct = round2(clamp(91 + (j - 1) * 5 + (sig.stressPct ?? 0) * -0.08, 72, 99.4));

  orders = Math.max(120, Math.round(orders));
  revenueUsd = Math.max(orders * 8, Math.round(revenueUsd));
  churnPct = round2(clamp(churnPct, 0.2, 28));
  conversionPct = round2(clamp(conversionPct, 0.2, 22));

  return {
    orders_7d: orders,
    revenue_7d_usd: revenueUsd,
    churn_pct: churnPct,
    conversion_pct: conversionPct,
    latency_ms: latencyMs,
    error_rate_pct: round2(clamp(0.55 + (sig.stressPct ?? 0) * 0.04, 0.08, 8)),
    fill_rate_pct: fillRatePct,
  };
}

/** Scalar used to scale sandbox patch intensity from narrative severity (0.35–1.25). */
export function narrativeStressMultiplier(insight?: InsightReport): number {
  if (!insight?.quantitativeVectors?.length) return 0.92;
  const sig = ingestVectors(insight.quantitativeVectors);
  const base = sig.stressPct ?? 12;
  return clamp(0.55 + base / 55, 0.35, 1.25);
}
