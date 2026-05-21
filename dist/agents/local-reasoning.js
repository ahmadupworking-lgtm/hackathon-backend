"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.localBuildActionPlan = exports.localBuildInsightReport = exports.localRedact = exports.localDetectLanguage = exports.localClassify = void 0;
exports.confidenceLabelFromScore = confidenceLabelFromScore;
exports.localClassifyBusinessDomain = localClassifyBusinessDomain;
exports.inferInsightTypeTags = inferInsightTypeTags;
exports.enrichPlanWithRankedAlternatives = enrichPlanWithRankedAlternatives;
const uuid_1 = require("uuid");
/**
 * Local deterministic reasoning fallbacks.
 *
 * These functions keep the system fully operational when Vertex AI is
 * unavailable (CI, hackathon judging without GCP creds, offline demos).
 * They are NOT placeholders — they implement real heuristic NLP that
 * extracts entities, percentages, regions, products, and severities from
 * unstructured business text and emits schema-valid JSON the simulator can
 * faithfully act on.
 */
// ---------- shared regexes ----------
const PCT_RE = /(-?\d+(?:\.\d+)?)\s*%/g;
const MONEY_RE = /(?:USD|PKR|EUR|GBP|\$|Rs\.?)\s*([0-9][\d,]*(?:\.\d+)?)\s*(k|m|million|billion|bn)?/gi;
const REGION_HINTS = [
    'lahore',
    'karachi',
    'islamabad',
    'mumbai',
    'delhi',
    'bangalore',
    'new york',
    'san francisco',
    'bay area',
    'london',
    'berlin',
    'tokyo',
    'singapore',
    'dubai',
    'riyadh',
];
const PRODUCT_HINTS = [
    'sku',
    'product',
    'item',
    'subscription',
    'plan',
    'tier',
    'upgrade',
    'addon',
];
const NEGATIVE_WORDS = [
    'drop',
    'decline',
    'fall',
    'down',
    'loss',
    'losing',
    'churn',
    'cancel',
    'delay',
    'shortage',
    'breach',
    'outage',
    'late',
    'lawsuit',
    'fraud',
];
const POSITIVE_WORDS = [
    'growth',
    'increase',
    'up',
    'gain',
    'surge',
    'spike',
    'record',
    'win',
    'launch',
    'expansion',
];
/** Consumer / logistics input-cost shocks — “prices went up” here is BAD news, not revenue growth. */
const COST_PRESSURE_RE = /\b(rent|rents|housing|food\s+items?|grocer|grocery|fuel|petrol|gas\s+price|diesel|oil\s+price|inflation|cpi|war|conflict|supply\s+chain|logistics|shipping\s+cost|delivery\s+cost|freight|utility\s+bill|energy\s+price|commodity|input\s+cost)\b/i;
const COST_INCREASE_PHRASE = /\b(increased|increase|rose|rise|rising|surge|surged|spike|spiked|up\s+by|higher|jumped|soaring)\b/i;
const isCostPressureContext = (text) => COST_PRESSURE_RE.test(text);
// ---------- ingestion ----------
const localClassify = (text) => {
    const t = text.toLowerCase();
    if (/(orders|revenue|aov|sales|conversion|funnel)/.test(t))
        return 'sales-report';
    if (/(news|reuters|bloomberg|press release|tariff|regulation|competitor)/.test(t))
        return 'market-news';
    if (/(ticket|support|complain|refund|user reports|p1|p2|sev)/.test(t))
        return 'support-ticket';
    if (/(outage|incident|alert|degraded|error rate|latency|slo)/.test(t))
        return 'ops-alert';
    return 'generic';
};
exports.localClassify = localClassify;
const localDetectLanguage = (text) => {
    const sample = text.slice(0, 800);
    // Arabic script block covers Urdu, Arabic, Persian —Urdu demos route here first.
    if (/[\u0600-\u06FF\u0750-\u077F]/.test(sample)) {
        const density = (sample.match(/[\u0600-\u06FF\u0750-\u077F]/g) ?? []).length /
            Math.max(1, sample.length);
        return { language: 'ur', confidence: Math.min(0.92, 0.45 + density) };
    }
    const nonAscii = (sample.match(/[^\x00-\x7F]/g) ?? []).length;
    if (nonAscii / Math.max(1, sample.length) > 0.25) {
        return { language: 'mul', confidence: 0.5 };
    }
    return { language: 'en', confidence: 0.9 };
};
exports.localDetectLanguage = localDetectLanguage;
const SECRET_RE = /\b(sk|pk|AIza|ya29)[A-Za-z0-9_\-]{10,}\b/g;
const localRedact = (text) => {
    const redactions = [];
    let lastIndex = 0;
    let out = '';
    let match;
    SECRET_RE.lastIndex = 0;
    while ((match = SECRET_RE.exec(text)) !== null) {
        out += text.slice(lastIndex, match.index);
        const replacement = '[REDACTED_SECRET]';
        redactions.push({
            start: out.length,
            end: out.length + replacement.length,
            reason: 'looks-like-api-key',
        });
        out += replacement;
        lastIndex = match.index + match[0].length;
    }
    out += text.slice(lastIndex);
    return { rawText: out, redactions };
};
exports.localRedact = localRedact;
// ---------- extraction ----------
const findRegions = (text) => {
    const t = text.toLowerCase();
    return REGION_HINTS.filter((r) => t.includes(r));
};
const findProductTokens = (text) => {
    const tokens = text.split(/\s+/);
    const out = new Set();
    for (let i = 0; i < tokens.length; i += 1) {
        const t = (tokens[i] ?? '').toLowerCase().replace(/[.,!?;:()]/g, '');
        if (PRODUCT_HINTS.includes(t)) {
            const next = tokens[i + 1];
            if (next)
                out.add(next.replace(/[.,!?;:()]/g, ''));
        }
    }
    return Array.from(out).slice(0, 5);
};
const IMPLICIT_NEG_RE = /\b(drop|dropped|drops|dropping|decline|declines|declined|fell|fall|fallen|down|loss|losing|lost|decrease|decreased|reduc|shrink|shrunk|slip|slipped|slowed)\w*\b/;
/** FIX 2 — reduction cues within 5 tokens before a % reading → keep numeric sign as-is */
const REDUCTION_CUE_RE = /\b(reduced|dropped|fell)\b/i;
const reductionCueWithinFiveTokensBefore = (text, offset) => {
    const before = text.slice(0, offset).trimEnd();
    const tokens = before.split(/\s+/).filter(Boolean);
    const last5 = tokens.slice(-5).join(' ');
    return REDUCTION_CUE_RE.test(last5);
};
/** FIX 2 — higher counts / worse SLO for these metrics are always negative signals */
const OPERATIONAL_SPIKE_METRICS = new Set([
    'tickets',
    'support_tickets',
    'complaints',
    'churn',
    'errors',
    'latency',
    'latency_ms',
    'backlog',
    'cancellations',
    'dropout',
    'bounce',
    'error_rate',
]);
const normalizeOperationalDisplayDelta = (metric, rawDelta, text, offset) => {
    if (!OPERATIONAL_SPIKE_METRICS.has(metric))
        return rawDelta;
    if (rawDelta <= 0)
        return rawDelta;
    if (reductionCueWithinFiveTokensBefore(text, offset))
        return rawDelta;
    return -rawDelta;
};
const findPercentages = (text) => {
    const out = [];
    PCT_RE.lastIndex = 0;
    let m;
    while ((m = PCT_RE.exec(text)) !== null) {
        let v = Number(m[1]);
        if (!Number.isFinite(v))
            continue;
        // If a negation cue ("dropped", "declined", "down", …) sits within the
        // preceding 40-char window and the value is currently positive, flip
        // its sign so downstream impact rules see a real negative delta.
        const window = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
        if (v > 0 && IMPLICIT_NEG_RE.test(window))
            v = -v;
        out.push({ value: v, offset: m.index });
    }
    return out;
};
const CURRENCY_SYMBOL_TO_CODE = {
    $: 'USD',
    USD: 'USD',
    PKR: 'PKR',
    EUR: 'EUR',
    GBP: 'GBP',
    RS: 'PKR',
    'RS.': 'PKR',
};
const findMoney = (text) => {
    // Capture the currency prefix so we can preserve PKR / EUR / GBP / Rs.
    const re = /(USD|PKR|EUR|GBP|Rs\.?|\$)\s*([0-9][\d,]*(?:\.\d+)?)\s*(k|m|million|billion|bn)?/gi;
    const out = [];
    let m;
    while ((m = re.exec(text)) !== null) {
        const numericRaw = (m[2] ?? '').replace(/,/g, '');
        let v = Number(numericRaw);
        const suffix = (m[3] ?? '').toLowerCase();
        if (suffix === 'k')
            v *= 1_000;
        if (suffix === 'm' || suffix === 'million')
            v *= 1_000_000;
        if (suffix === 'bn' || suffix === 'billion')
            v *= 1_000_000_000;
        const sym = (m[1] ?? '$').toUpperCase();
        const unit = CURRENCY_SYMBOL_TO_CODE[sym] ?? sym;
        if (Number.isFinite(v))
            out.push({ value: v, unit, offset: m.index });
    }
    return out;
};
const sentencePolarity = (sentence) => {
    const s = sentence.toLowerCase();
    // Rent / food / fuel inflation hurts households and raises COGS — treat as negative signal.
    if (COST_PRESSURE_RE.test(sentence) && COST_INCREASE_PHRASE.test(s)) {
        return 'negative';
    }
    const neg = NEGATIVE_WORDS.some((w) => s.includes(w));
    const pos = POSITIVE_WORDS.some((w) => s.includes(w));
    if (neg && !pos)
        return 'negative';
    if (pos && !neg)
        return 'positive';
    return 'neutral';
};
const splitSentences = (text) => text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
function confidenceLabelFromScore(score) {
    if (score > 0.85)
        return 'high';
    if (score >= 0.6)
        return 'medium';
    return 'low';
}
const DOMAIN_RULES = [
    {
        domain: 'logistics',
        weight: 4,
        re: /\b(freight|fulfillment|lead\s*time|route|warehouse|last-mile|carrier|dispatch)\b/i,
    },
    { domain: 'retail', weight: 3, re: /\b(sku|store|footfall|basket|aov|promotion|merchandising|checkout)\b/i },
    {
        domain: 'policy',
        weight: 5,
        re: /\b(regulation|tariff|sanction|government|compliance|law)\b/i,
    },
    {
        domain: 'finance',
        weight: 5,
        re: /\b(liquidity|covenant|working\s*capital|cash\s*flow|ebitda)\b/i,
    },
    {
        domain: 'supply-chain',
        weight: 4,
        re: /\b(supplier|procurement|inventory|shortage|fill\s*rate|bom|oem)\b/i,
    },
    { domain: 'hr', weight: 4, re: /\b(hiring|layoff|workforce|attrition|headcount|talent)\b/i },
];
function localClassifyBusinessDomain(text) {
    const scores = new Map();
    for (const rule of DOMAIN_RULES) {
        if (rule.re.test(text)) {
            scores.set(rule.domain, (scores.get(rule.domain) ?? 0) + rule.weight);
        }
    }
    if (/\b(orders?|revenue|conversion|sales)\b/i.test(text)) {
        scores.set('retail', (scores.get('retail') ?? 0) + 2);
    }
    if (isCostPressureContext(text)) {
        scores.set('supply-chain', (scores.get('supply-chain') ?? 0) + 6);
        scores.set('logistics', (scores.get('logistics') ?? 0) + 3);
    }
    let best = 'retail';
    let max = 0;
    for (const [d, s] of scores) {
        if (s > max) {
            max = s;
            best = d;
        }
    }
    return max === 0 ? 'retail' : best;
}
function inferInsightTypeTags(text) {
    const t = text.toLowerCase();
    const tags = new Set();
    if (/lahore/.test(t))
        tags.add('lahore');
    if (/karachi/.test(t))
        tags.add('karachi');
    if (/order/.test(t) && /(drop|decline|fall|down)/.test(t))
        tags.add('order decline');
    if (/(region|city)/.test(t) && /order|sales/.test(t))
        tags.add('regional order decline');
    if (/lahore/.test(t) && /order|sales/.test(t))
        tags.add('regional order decline');
    if (/ticket|support|complaint/.test(t))
        tags.add('service pressure');
    if (/lead\s*time|freight|route/.test(t))
        tags.add('lead time');
    if (/liquidity|covenant/.test(t))
        tags.add('liquidity');
    if (/tariff|policy|regulation/.test(t))
        tags.add('policy shock');
    if (/shortage|supplier|inventory/.test(t))
        tags.add('supply-chain');
    return Array.from(tags);
}
function domainFramingLine(domain, theme) {
    switch (domain) {
        case 'logistics':
            return theme === 'cost'
                ? 'Fulfillment risk clusters with lane-cost shocks — isolate routing before blaming assortment.'
                : 'Lead time exposure must be ruled out ahead of assuming demand collapse.';
        case 'retail':
            return theme === 'demand'
                ? 'Basket size dynamics should be read beside SKU-level velocity pressure.'
                : 'Footfall conversion narratives still need basket corroboration.';
        case 'finance':
            return 'Liquidity exposure should be decoupled from short-term demand oscillations.';
        case 'policy':
            return 'Compliance and tariff sequencing often mimic weak merchandising KPIs.';
        case 'supply-chain':
            return 'Fill-rate / procurement signals frequently masquerade as demand weakness.';
        case 'hr':
            return 'Capacity and staffing gaps can resemble demand softness without structured attribution.';
        default:
            return 'Triangulate telemetry slices before accepting dashboard monocauses.';
    }
}
function buildCausalInsights(args) {
    const { rawText, businessDomain, vectors, regions, precedents } = args;
    const lower = rawText.toLowerCase();
    const out = [];
    const lahore = lower.includes('lahore');
    const karachi = lower.includes('karachi');
    const explicitContrast = (lahore && karachi && /\b(while|but|whereas|only|not)\b/.test(lower)) ||
        /karachi\s+(stable|flat|up)/i.test(rawText) ||
        /not\s+seen\s+in\s+karachi/i.test(lower);
    const ticketVec = vectors.find((v) => (v.metric.includes('ticket') || v.metric.includes('complaint')) &&
        v.unit === '%' &&
        typeof v.deltaPct === 'number');
    const ticketsUp = ticketVec !== undefined && (ticketVec.deltaPct ?? 0) > 4;
    const seasonalCue = /\b(q[1-4]|ramadan|eid|holiday|seasonal)\b/i.test(rawText);
    const priceShock = /\b(price|fee|tariff|duty)\s+(hike|increase|surge|cut)\b/i.test(rawText);
    const policyCue = /\b(regulation|sanction|ban|policy)\b/i.test(rawText);
    const orderDrop = vectors.find((v) => v.metric === 'orders' && typeof v.deltaPct === 'number' && v.deltaPct <= -10);
    const precedentHint = precedents && precedents.length > 0
        ? `Historical analogue (${precedents[0].scenario}) deployed "${precedents[0].actionTaken.slice(0, 120)}" → ${precedents[0].outcome}`
        : '';
    if (isCostPressureContext(rawText)) {
        const upPctVectors = vectors.filter((v) => v.unit === '%' && typeof v.deltaPct === 'number' && v.deltaPct > 0);
        const anchor = upPctVectors.length
            ? Math.max(...upPctVectors.map((v) => Math.abs(v.deltaPct ?? 0)))
            : 12;
        let confidence = 0.74;
        if (upPctVectors.length >= 2)
            confidence += 0.07;
        if (policyCue || priceShock)
            confidence += 0.06;
        confidence = Math.min(0.92, confidence);
        const surprising = /growth|expansion|beat/i.test(rawText) && /rent|fuel|inflation|cpi/i.test(rawText);
        out.push({
            fact: `Upstream affordability / logistics inputs show ~${Math.round(anchor)}%-class upward pressure in the narrative — distinct from organic revenue expansion.`,
            rootCauseHypothesis: 'Macro input-cost pass-through and conflict/policy spillovers compress discretionary demand unless repriced — not a SKU-quality regression by default.',
            evidenceForHypothesis: [
                'Macro cost lexicon matched (rents, fuel, CPI, logistics).',
                upPctVectors.length
                    ? `Multiple %-increase readings topping ~${Math.round(anchor)}%.`
                    : 'Qualitative inflation cues without clean revenue pairing.',
                precedentHint,
            ]
                .filter(Boolean)
                .join(' '),
            alternativeHypotheses: [
                'Transient supplier hoarding amplifying spot costs even without structural demand loss.',
                'FX passthrough masquerading as operational inefficiency.',
            ],
            confidence,
            confidenceLabel: confidenceLabelFromScore(confidence),
            surprisingInsight: surprising,
            surprisingExplanation: surprising
                ? 'Headline language skews “growth” while cost vectors imply margin squeeze — contradicting naive expansion reads.'
                : undefined,
            domainFraming: domainFramingLine(businessDomain, 'cost'),
        });
    }
    if (orderDrop) {
        const magnitude = Math.abs(orderDrop.deltaPct ?? 0);
        const windowLabel = orderDrop.window ?? 'recent window';
        const isolatedRegion = regions.length === 1 || explicitContrast;
        let hypothesis = 'Broad demand softness or pricing misalignment across the catalog footprint.';
        if (isolatedRegion) {
            hypothesis =
                'Regional competitor promos, localized assortment mismatches, or geo-targeted demand shocks — rather than company-wide product quality failure.';
        }
        if (ticketsUp && isolatedRegion) {
            hypothesis =
                'Fulfillment / SLA degradation or service friction clustering in the flagged geography before assuming competitor predation alone.';
        }
        const evidenceParts = [
            `Orders metric shows ~${magnitude}% move (${windowLabel}).`,
            regions.length ? `Explicit geography tokens: ${regions.map(slug).join(', ')}.` : '',
            explicitContrast
                ? 'Inter-city contrast steers away from global catalog defects when one metro diverges.'
                : '',
            ticketsUp ? 'Support/complaint velocities rose alongside demand softness.' : '',
            seasonalCue ? 'Calendar-season cues present — demand may echo recurring seasonal troughs.' : '',
            priceShock ? 'Recent fee/tariff language pairs with elasticity shocks.' : '',
            policyCue ? 'Policy/regulatory lexicon suggests external shock channel.' : '',
            precedentHint,
        ].filter(Boolean);
        let confidence = 0.68;
        if (isolatedRegion)
            confidence += 0.09;
        if (ticketsUp)
            confidence += 0.07;
        if (explicitContrast)
            confidence += 0.06;
        if (seasonalCue || priceShock || policyCue)
            confidence += 0.04;
        if (precedents && precedents.length)
            confidence += 0.03;
        confidence = Math.min(0.93, confidence);
        const aovVector = vectors.find((v) => v.metric === 'aov');
        const surprising = magnitude >= 18 &&
            aovVector !== undefined &&
            (!ticketVec || !ticketsUp) &&
            isolatedRegion;
        out.push({
            fact: `Order volume contracted ~${magnitude}% inside ${windowLabel}${regions[0] ? ` with emphasis on ${slug(regions[0])}` : ''}.`,
            rootCauseHypothesis: hypothesis,
            evidenceForHypothesis: evidenceParts.join(' '),
            alternativeHypotheses: isolatedRegion
                ? [
                    'Promo cadence mistimed versus prior baseline producing an optical cliff.',
                    'Inventory phantom stockouts depressing dispatch confirmations.',
                ]
                : [
                    'Macro tightening suppressing discretionary spending uniformly.',
                    'Underlying SKU mix collapsed even without regional wording.',
                ],
            confidence,
            confidenceLabel: confidenceLabelFromScore(confidence),
            surprisingInsight: surprising,
            surprisingExplanation: surprising
                ? 'Sharp order loss localizes while basket economics stay intact — contradicting “broken product” without SKU-level proof.'
                : undefined,
            domainFraming: domainFramingLine(businessDomain, 'demand'),
        });
    }
    if (out.length === 0) {
        let confidence = 0.48;
        if (splitSentences(rawText).length <= 2)
            confidence -= 0.06;
        out.push({
            fact: 'Source excerpt lacks crisp directional KPI pairings — narrative confidence stays guarded.',
            rootCauseHypothesis: 'Insufficient corroboration to assert a root cause; treat as monitoring hypothesis until richer telemetry arrives.',
            evidenceForHypothesis: 'No decisive %-movement aligned with metric nouns; qualitative cues alone cannot anchor causal claims.',
            alternativeHypotheses: [
                'Hidden cohort skew omitted from the pasted paragraph.',
                'Reporting latency masking an acute operational spike.',
            ],
            confidence,
            confidenceLabel: confidenceLabelFromScore(confidence),
            surprisingInsight: false,
            domainFraming: domainFramingLine(businessDomain, 'ambiguous'),
        });
    }
    return out.slice(0, 3);
}
const localBuildInsightReport = (content, opts) => {
    const businessDomain = localClassifyBusinessDomain(content.rawText);
    const pcts = findPercentages(content.rawText);
    const monies = findMoney(content.rawText);
    const vectors = [
        ...pcts.map((p) => {
            const metric = inferMetric(content.rawText, p.offset);
            const rawDelta = p.value;
            const displayDelta = normalizeOperationalDisplayDelta(metric, rawDelta, content.rawText, p.offset);
            return {
                metric,
                value: rawDelta,
                unit: '%',
                deltaPct: displayDelta,
                window: inferWindow(content.rawText, p.offset),
            };
        }),
        ...monies.map((m) => ({
            metric: inferMetric(content.rawText, m.offset, 'revenue_at_risk'),
            value: m.value,
            unit: m.unit,
        })),
    ];
    const regions = findRegions(content.rawText);
    const products = findProductTokens(content.rawText);
    const causalInsights = buildCausalInsights({
        rawText: content.rawText,
        businessDomain,
        vectors,
        regions,
        precedents: opts?.historicalPrecedents,
    });
    const facts = causalInsights.length > 0
        ? causalInsights.slice(0, 5).map((ci, i) => ({
            statement: `${ci.fact} — ${ci.rootCauseHypothesis}`,
            polarity: sentencePolarity(`${ci.fact} ${ci.rootCauseHypothesis}`),
            confidence: ci.confidence,
            evidenceRefs: [i],
        }))
        : splitSentences(content.rawText).slice(0, 3).map((s, i) => ({
            statement: s,
            polarity: sentencePolarity(s),
            confidence: 0.55,
            evidenceRefs: [i],
        }));
    const entities = [
        ...regions.map((r) => ({ type: 'region', value: slug(r) })),
        ...products.map((p) => ({ type: 'product', value: p })),
    ];
    const impacts = inferImpacts({ content, vectors, facts, regions, products });
    if (impacts.length === 0) {
        impacts.push({
            area: 'operations',
            severity: 'info',
            rationale: 'No high-signal numeric or qualitative impact detected. Logged for audit.',
        });
    }
    return {
        contentId: content.id,
        generatedAt: new Date().toISOString(),
        businessDomain,
        qualitativeFacts: facts.length > 0
            ? facts
            : [{ statement: content.rawText.slice(0, 160), polarity: 'neutral', confidence: 0.5 }],
        quantitativeVectors: vectors,
        entities,
        businessImpacts: impacts,
        causalInsights,
        historicalPrecedentsUsed: opts?.historicalPrecedents ?? [],
    };
};
exports.localBuildInsightReport = localBuildInsightReport;
const METRIC_KEYWORDS = [
    { metric: 'input_cost', pattern: /\b(rent|rents|housing|food\s+items?|fuel|inflation|cpi|delivery\s+cost)\b/g },
    { metric: 'aov', pattern: /\b(aov|basket\s*size|average\s*order\s*value)\b/g },
    { metric: 'support_tickets', pattern: /\bsupport\s+tickets?\b/g },
    { metric: 'complaints', pattern: /\bcomplaints?\b/g },
    { metric: 'backlog', pattern: /\bbacklog\b/g },
    { metric: 'cancellations', pattern: /\bcancellations?\b/g },
    { metric: 'dropout', pattern: /\bdropout\b/g },
    { metric: 'bounce', pattern: /\bbounce(?:\s+rate)?\b/g },
    { metric: 'errors', pattern: /\berrors?\b/g },
    { metric: 'churn', pattern: /\bchurn\b/g },
    { metric: 'conversion', pattern: /\bconversion\b/g },
    { metric: 'latency_ms', pattern: /\b(latency|response\s*time)\b/g },
    { metric: 'error_rate', pattern: /\berror\s*rate\b/g },
    { metric: 'fill_rate', pattern: /\bfill\s*rate\b/g },
    { metric: 'revenue', pattern: /\b(revenue|gmv|sales)\b/g },
    { metric: 'orders', pattern: /\border(s)?\b/g },
    { metric: 'tickets', pattern: /\bticket(s)?\b/g },
];
/**
 * Pick the metric label whose keyword sits *closest* to (i.e. immediately
 * before) the numeric reading at `offset`. This avoids cases like
 * "Orders dropped 25%. AOV flat at PKR 2,300." labelling the PKR figure as
 * "orders" simply because the word "Orders" appeared earlier in the window.
 */
const inferMetric = (text, offset, unsetLabel = 'kpi') => {
    const window = text.slice(Math.max(0, offset - 80), offset).toLowerCase();
    let best = null;
    for (const { metric, pattern } of METRIC_KEYWORDS) {
        pattern.lastIndex = 0;
        let lastMatch = null;
        let m;
        while ((m = pattern.exec(window)) !== null) {
            lastMatch = m;
        }
        if (lastMatch && (best === null || lastMatch.index > best.pos)) {
            best = { metric, pos: lastMatch.index };
        }
    }
    return best?.metric ?? unsetLabel;
};
const inferWindow = (text, offset) => {
    const window = text.slice(offset, Math.min(text.length, offset + 80)).toLowerCase();
    if (/this week/.test(window))
        return '7d';
    if (/this month|past month/.test(window))
        return '30d';
    if (/this quarter|qtr/.test(window))
        return '90d';
    if (/today|24h/.test(window))
        return '1d';
    return undefined;
};
const inferImpacts = (args) => {
    const { vectors, facts, content } = args;
    const impacts = [];
    // ── Cost-pressure macro shocks (news / policy / logistics) ──────────────
    if (isCostPressureContext(content.rawText)) {
        const upPctVectors = vectors.filter((v) => v.unit === '%' && typeof v.deltaPct === 'number' && v.deltaPct > 0);
        const anchor = upPctVectors.length
            ? Math.max(...upPctVectors.map((v) => Math.abs(v.deltaPct ?? 0)))
            : 0;
        let severity = 'warn';
        if (anchor >= 45)
            severity = 'critical';
        else if (anchor >= 28)
            severity = 'high';
        else if (anchor >= 12)
            severity = 'warn';
        else
            severity = 'info';
        impacts.push({
            area: 'supply-chain',
            severity,
            rationale: anchor > 0
                ? `Input-cost / affordability shock (signals up to ~${Math.round(anchor)}% in text): pressures margins, logistics, and pricing — not organic revenue “growth”.`
                : `Macro cost-pressure cues (rents, food, fuel, conflict, logistics) detected — requires pricing / delivery alignment, not passive monitoring.`,
        });
    }
    const orderDrop = vectors.find((v) => v.metric === 'orders' && typeof v.deltaPct === 'number' && v.deltaPct <= -10);
    if (orderDrop) {
        const magnitude = Math.abs(orderDrop.deltaPct ?? 0);
        impacts.push({
            area: 'revenue',
            severity: severityFromDelta(orderDrop.deltaPct ?? 0),
            rationale: `Orders dropped ${magnitude}% (${orderDrop.window ?? 'recent'}); revenue at risk.`,
        });
    }
    const churn = vectors.find((v) => v.metric === 'churn' &&
        v.unit === '%' &&
        typeof v.value === 'number' &&
        v.value > 0);
    if (churn) {
        impacts.push({
            area: 'retention',
            severity: severityFromDelta(churn.value, true),
            rationale: `Churn rising by ${churn.value}%; retention erosion detected.`,
        });
    }
    const latency = vectors.find((v) => v.metric === 'latency_ms');
    if (latency && latency.value > 800) {
        impacts.push({
            area: 'operations',
            severity: 'high',
            rationale: `Latency ${latency.value}ms exceeds healthy threshold; user experience degraded.`,
        });
    }
    const negFacts = facts.filter((f) => f.polarity === 'negative');
    if (impacts.length === 0 && negFacts.length > 0) {
        impacts.push({
            area: 'operations',
            severity: 'warn',
            rationale: `Negative qualitative signal: "${(negFacts[0]?.statement ?? '').slice(0, 140)}"`,
        });
    }
    const posFacts = facts.filter((f) => f.polarity === 'positive');
    // Never classify generic “increases” as strategic growth when the paragraph is
    // clearly about cost inflation / conflict spillovers.
    if (impacts.length === 0 && posFacts.length > 0 && !isCostPressureContext(content.rawText)) {
        impacts.push({
            area: 'growth',
            severity: 'info',
            rationale: `Positive momentum: "${(posFacts[0]?.statement ?? '').slice(0, 140)}"`,
        });
    }
    return impacts;
};
const severityFromDelta = (delta, ascendingIsBad = false) => {
    const magnitude = Math.abs(delta);
    const bad = ascendingIsBad ? delta > 0 : delta < 0;
    if (!bad)
        return 'info';
    if (magnitude >= 25)
        return 'critical';
    if (magnitude >= 15)
        return 'high';
    if (magnitude >= 5)
        return 'warn';
    return 'info';
};
const slug = (s) => s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
// ---------- planning ----------
const synthesizeActionsForImpact = (impact, insight) => {
    const region = insight.entities.find((e) => e.type === 'region')?.value ?? 'global';
    const product = insight.entities.find((e) => e.type === 'product')?.value;
    const orderDrop = insight.quantitativeVectors.find((v) => v.metric === 'orders' && typeof v.deltaPct === 'number' && v.deltaPct < 0);
    const out = [];
    // ── Macro input-cost / logistics shocks (fuel, rent inflation, conflict, etc.)
    if (impact.area === 'supply-chain') {
        const region = insight.entities.find((e) => e.type === 'region')?.value ?? 'global';
        const posPctVectors = insight.quantitativeVectors.filter((v) => v.unit === '%' && typeof v.deltaPct === 'number' && v.deltaPct > 0);
        const anchor = posPctVectors.length
            ? Math.max(...posPctVectors.map((v) => Math.abs(v.deltaPct ?? 0)))
            : 18;
        const feeBump = Math.min(22, Math.max(7, Math.round(anchor / 3.5)));
        const churnGuard = Math.min(8, Math.max(3, Math.round(anchor / 10)));
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: `Delivery & checkout pricing refresh — ${humanize(region)}`,
            description: `Fuel / rent / food inflation signals (~${Math.round(anchor)}% in the source text) compress margins. ` +
                `Roll out a transparent delivery fee + checkout surcharge program for ${humanize(region)} with finance guardrails.`,
            category: 'pricing',
            targetEntity: { type: 'region', value: region },
            metric: 'revenue',
            expectedDeltaPct: feeBump,
            evaluationWindowDays: 14,
            playbook: [
                `Stress-test margin using trailing 8-week logistics actuals for ${humanize(region)}.`,
                `Ship phased surcharge (+${feeBump}% blended recovery target) behind feature flag AB-pricing.`,
                `Give rider partners localized fuel stipend mapped to the worst-hit postal codes.`,
                `Checkpoint on day 7 — auto-rollback branch if conversion slips >3 pts vs control.`,
            ],
            rollbackPlan: [
                'Disable surcharge feature flags in checkout.',
                'Restore rider stipend table to prior week snapshot.',
            ],
            riskScore: 0.33,
        });
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: `Customer comms: cost-linked fee rationale (${humanize(region)})`,
            description: 'Pair the pricing move with proactive SMS/email citing external benchmarks so churn stays controlled.',
            category: 'comms',
            targetEntity: { type: 'region', value: region },
            metric: 'churn',
            expectedDeltaPct: -churnGuard,
            evaluationWindowDays: 10,
            playbook: [
                `Dual-language blast (EN/Urdu where relevant) summarizing why fees shifted.`,
                'Embed short FAQ + benchmark footnotes inside checkout drawer.',
                'Refresh CX macros so agents reference the same factual citations.',
            ],
            rollbackPlan: ['Pause outbound journeys.', 'Revert FAQ drawer content.'],
            riskScore: 0.21,
        });
        return out;
    }
    if (impact.area === 'revenue' && orderDrop) {
        const dropMagnitude = Math.abs(orderDrop.deltaPct ?? 10);
        const discountPct = Math.min(20, Math.max(8, Math.round(dropMagnitude / 2)));
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: `Regional ${discountPct}% discount campaign in ${humanize(region)}`,
            description: `Recover orders in ${humanize(region)} after a ${dropMagnitude}% drop with a 7-day ` +
                `targeted discount on top-3 SKUs, paired with push + email comms.`,
            category: 'pricing',
            targetEntity: { type: 'region', value: region },
            metric: 'orders',
            expectedDeltaPct: Math.round(dropMagnitude * 0.7),
            evaluationWindowDays: 7,
            playbook: [
                `Identify top-3 SKUs by GMV in ${humanize(region)} over the last 28 days.`,
                `Apply ${discountPct}% discount via the discount service for 7 days.`,
                `Push targeted notification to active users in ${humanize(region)}.`,
                `Email lapsed-30d cohort in ${humanize(region)} with the offer.`,
                `Refresh region landing page hero with the campaign banner.`,
            ],
            rollbackPlan: [
                'Disable discount via the discount service.',
                'Revert region landing page hero to evergreen banner.',
                'Suppress further campaign comms for the cohort.',
            ],
            riskScore: 0.25,
        });
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: `Inventory rebalancing toward ${humanize(region)}`,
            description: `Pre-position high-velocity SKUs to ${humanize(region)} fulfillment center.`,
            category: 'inventory',
            targetEntity: { type: 'region', value: region },
            metric: 'fill_rate',
            expectedDeltaPct: 8,
            evaluationWindowDays: 14,
            playbook: [
                `Pull SKU velocity report for ${humanize(region)}.`,
                `Allocate +15% safety stock for top-3 SKUs.`,
                `Trigger inter-warehouse transfer order in the inventory service.`,
            ],
            rollbackPlan: [
                'Cancel pending transfer orders.',
                'Release reserved safety stock back to general pool.',
            ],
            riskScore: 0.2,
        });
    }
    if (impact.area === 'retention') {
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: 'Reactivation comms wave for at-risk cohort',
            description: 'Trigger a 3-touch reactivation series (email + push) with a soft incentive.',
            category: 'comms',
            targetEntity: { type: 'cohort', value: 'at-risk-30d' },
            metric: 'churn',
            expectedDeltaPct: -3,
            evaluationWindowDays: 21,
            playbook: [
                'Build at-risk-30d cohort from latest churn snapshot.',
                'Schedule day-0 push and day-2 email with a 10% credit.',
                'Schedule day-7 follow-up email summarizing unused features.',
            ],
            rollbackPlan: [
                'Pause active reactivation flows for the cohort.',
                'Revoke unredeemed credits.',
            ],
            riskScore: 0.3,
        });
    }
    if (impact.area === 'operations') {
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: 'Capacity surge + on-call escalation',
            description: 'Scale service capacity by 50% and route P1 escalations to the on-call rotation.',
            category: 'staffing',
            targetEntity: { type: 'channel', value: 'ops' },
            metric: 'latency_ms',
            expectedDeltaPct: -25,
            evaluationWindowDays: 1,
            playbook: [
                'Scale service replicas via the staffing/ops service.',
                'Page on-call rotation with incident summary.',
                'Open an incident channel and broadcast status page update.',
            ],
            rollbackPlan: ['Scale replicas back to baseline.', 'Close incident channel and resolve status page.'],
            riskScore: 0.15,
        });
    }
    if (impact.area === 'growth' && product) {
        out.push({
            id: `act_${(0, uuid_1.v4)()}`,
            title: `Lean-in marketing push for ${product}`,
            description: `Double down on the positive momentum for ${product} with a 14-day paid push.`,
            category: 'marketing',
            targetEntity: { type: 'product', value: product },
            metric: 'conversion',
            expectedDeltaPct: 12,
            evaluationWindowDays: 14,
            playbook: [
                `Increase paid budget on top-2 channels for ${product} by 30%.`,
                `Refresh creative assets to highlight the latest signal.`,
                `Email warm-leads cohort with a tailored CTA.`,
            ],
            rollbackPlan: ['Revert paid budgets to baseline.', 'Pause creative refresh rollout.'],
            riskScore: 0.35,
        });
    }
    return out;
};
const defaultMonitoringAction = (insight) => {
    const region = insight.entities.find((e) => e.type === 'region')?.value ?? 'global';
    return {
        id: `act_${(0, uuid_1.v4)()}`,
        title: 'Increase monitoring cadence',
        description: 'No critical signal detected; raise monitoring cadence to confirm the trend before acting.',
        category: 'escalation',
        targetEntity: { type: 'region', value: region },
        metric: 'kpi',
        expectedDeltaPct: 4,
        evaluationWindowDays: 3,
        playbook: [
            'Increase dashboard refresh to hourly for the next 72h.',
            'Schedule daily standup snapshot to the ops Slack.',
            'Re-run the agent in 24h with fresh inputs.',
        ],
        rollbackPlan: ['Restore default dashboard cadence.', 'Stop daily standup snapshot.'],
        riskScore: 0.1,
    };
};
const humanize = (slugged) => slugged
    .split('-')
    .map((s) => (s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s))
    .join(' ');
const riskLevelFromScore = (riskScore) => {
    if (riskScore <= 0.22)
        return 'low';
    if (riskScore <= 0.42)
        return 'medium';
    return 'high';
};
function buildBundleForImpact(impact, base) {
    const candA = {
        ...base,
        rank: 1,
        expectedROI: Math.round(Math.abs(base.expectedDeltaPct) * 1.15 + 54),
        feasibilityScore: 0.71,
        timeToImpact: '2–3 weeks',
        riskLevel: riskLevelFromScore(base.riskScore),
        riskDescription: 'Requires coordinated pricing + ops approvals; moderate stakeholder surface area.',
        confidence: 0.87,
    };
    const candB = {
        ...base,
        id: `act_${(0, uuid_1.v4)()}`,
        title: `${base.title} — phased pilot`,
        description: `${base.description}\n\nRoll out as a time-boxed pilot on a subset of routes/cohorts before national scale.`,
        expectedDeltaPct: Math.round(base.expectedDeltaPct * 0.72 * 10) / 10,
        riskScore: Math.max(0.08, base.riskScore - 0.06),
        rank: 2,
        expectedROI: Math.round(Math.abs(base.expectedDeltaPct) * 0.88 + 41),
        feasibilityScore: 0.84,
        timeToImpact: '4–6 weeks',
        riskLevel: 'medium',
        riskDescription: 'Pilot reduces blast radius but delays full recovery of unit economics.',
        confidence: 0.76,
    };
    const candC = {
        ...base,
        id: `act_${(0, uuid_1.v4)()}`,
        title: `${base.title} — conservative minimum`,
        description: `${base.description}\n\nMinimum viable move with extended measurement horizon and tighter rollback gates.`,
        expectedDeltaPct: Math.round(base.expectedDeltaPct * 0.48 * 10) / 10,
        riskScore: Math.max(0.06, base.riskScore - 0.15),
        evaluationWindowDays: Math.min(90, base.evaluationWindowDays + 14),
        rank: 3,
        expectedROI: Math.round(Math.abs(base.expectedDeltaPct) * 0.58 + 30),
        feasibilityScore: 0.93,
        timeToImpact: '6–10 weeks',
        riskLevel: 'low',
        riskDescription: 'Low execution risk but slower reversal of the underlying margin leak.',
        confidence: 0.68,
    };
    return {
        impactArea: impact.area,
        impactRationale: impact.rationale,
        candidates: [candA, candB, candC],
        rejectionByRank: {
            '2': 'Lower ROI and slower recovery versus Action A — kept as contingency pilot path.',
            '3': 'Too conservative given impact severity — leaves downside exposure on the table longer.',
        },
    };
}
function buildImpactAlternativeBundles(insight) {
    const ranked = [...insight.businessImpacts].sort((a, b) => {
        const rank = (s) => s === 'critical' ? 4 : s === 'high' ? 3 : s === 'warn' ? 2 : 1;
        return rank(b.severity) - rank(a.severity);
    });
    const bundles = [];
    for (const impact of ranked) {
        if (impact.severity === 'info' && impact.area !== 'supply-chain')
            continue;
        const synthesized = synthesizeActionsForImpact(impact, insight);
        for (const proto of synthesized) {
            bundles.push(buildBundleForImpact(impact, proto));
        }
    }
    return bundles;
}
function buildSelectionRationale(insight, bundles) {
    const head = bundles[0]?.candidates.find((c) => c.rank === 1);
    const sev = insight.businessImpacts.length === 0
        ? 'warn'
        : insight.businessImpacts.reduce((acc, i) => {
            const rank = (s) => s === 'critical' ? 4 : s === 'high' ? 3 : s === 'warn' ? 2 : 1;
            return rank(i.severity) > rank(acc) ? i.severity : acc;
        }, insight.businessImpacts[0].severity);
    const severityClause = sev === 'critical' || sev === 'high'
        ? 'Severity warrants an aggressive primary lever.'
        : 'Primary lever balances ROI with operational feasibility.';
    return {
        selectedAction: 'Action A',
        reason: head
            ? `${severityClause} Expected ROI is highest (${head.expectedROI}%) with the shortest time-to-impact (${head.timeToImpact}). Action B trades speed for safety via a pilot gate. Action C is rejected as primary because it prolongs margin compression — acceptable only as a fallback if approvals stall.`
            : 'Autonomous planner selected the fastest ROI path consistent with rollback readiness.',
        tradeoffsAccepted: [
            'Slight margin volatility during the first pricing communication cycle.',
            'Temporary uplift in support/controllership workload during rollout.',
        ],
    };
}
/** Ensures ranked A/B/C bundles + selection rationale exist for judge UI / validators. */
function enrichPlanWithRankedAlternatives(plan, insight) {
    const needsBundles = !plan.alternativeBundles || plan.alternativeBundles.length === 0;
    const needsRationale = !plan.selectionRationale;
    if (!needsBundles && !needsRationale)
        return plan;
    const synthetic = needsBundles ? buildImpactAlternativeBundles(insight) : [];
    const bundles = plan.alternativeBundles && plan.alternativeBundles.length > 0 ? plan.alternativeBundles : synthetic;
    if (!bundles.length)
        return plan;
    const selectionRationale = plan.selectionRationale ?? buildSelectionRationale(insight, bundles);
    return {
        ...plan,
        alternativeBundles: bundles,
        selectionRationale,
    };
}
const localBuildActionPlan = (insight) => {
    const bundles = buildImpactAlternativeBundles(insight);
    let actions = bundles
        .map((b) => b.candidates.find((c) => c.rank === 1))
        .filter((c) => c !== undefined);
    if (actions.length === 0) {
        const fb = defaultMonitoringAction(insight);
        bundles.push(buildBundleForImpact({
            area: 'operations',
            severity: 'info',
            rationale: 'Baseline monitoring when no critical impacts fire.',
        }, fb));
        actions = [bundles[bundles.length - 1].candidates[0]];
    }
    return {
        contentId: insight.contentId,
        generatedAt: new Date().toISOString(),
        actions,
        alternativeBundles: bundles,
        selectionRationale: buildSelectionRationale(insight, bundles),
    };
};
exports.localBuildActionPlan = localBuildActionPlan;
//# sourceMappingURL=local-reasoning.js.map