// src/ai/ticker-context.ts — facts about one ticker (optionally one position or watchlist entry) for
// Ask Coach, AI Read and thesis drift. buildTickerContext is pure; gatherTickerContext is the
// this-typed adapter. Counts, date gaps and comparisons are computed here: JEV can't count.

import type { EarningsSurprise, SignalsData, StockMetrics } from '../types/integrations.js'
import type { WatchlistEntry } from '../types/watchlist.js'
import type { AIReadView } from '../types/ai.js'
import {
    computeAssignmentConvictionScore,
    computeBalanceSheetScore,
    computePreTradeRiskScore,
    computeValuationScore,
    type ConvictionGrade,
    type HealthGrade,
    type RiskTrafficLight,
    type Score,
    type ValuationGrade
} from '../calculations/stock-scores.js'
import {
    daysBetweenIso,
    resolveTickerPrice,
    targetStatus,
    tradeQuoteFacts,
    type PriceSource,
    type TradeQuoteFacts,
    type TradeQuoteLike
} from '../calculations/market-facts.js'
import { positionLabel, shortLegDistancePct } from './coach-context.js'
import { toFiniteNumber } from '@utils/formatting'
import { todayISO } from '@utils/dates'

type AnyRecord = Record<string, unknown>

export interface TickerContextInput {
    ticker: string
    now: Date
    prices: { schwab?: unknown; finnhub?: unknown; snapshot?: unknown }
    previousClose: number | null
    metrics: StockMetrics | null
    signals: SignalsData | null
    earningsSurprises: EarningsSurprise[] | null
    upcomingEarningsDate: string | null
    /** Finnhub industry from the company profile, when loaded. */
    sector?: string | null
    trade: AnyRecord | null
    tradeClosed: boolean
    tradeQuote: TradeQuoteLike | null
    watchlistEntry: WatchlistEntry | null
    aiRead: AIReadView | null
}

/** A score without its tooltip rows. Grade 'none' = not rated. */
type ScoreSummary<Grade extends string> = Omit<Score<Grade>, 'facts'>

export interface TickerContext {
    ticker: string
    asOf: string
    price: number | null
    priceSource: PriceSource | null
    momentum: { d5Pct: number | null; w13Pct: number | null; w52Pct: number | null } | null
    /** App label from the 13- and 52-week returns: both up, both down, or split. */
    trend: 'up' | 'down' | 'mixed' | null
    /**
     * Where the price sits against its 52-week range, in % (fromHighPct is ≤ 0, fromLowPct ≥ 0 in the
     * usual case); positionPct is 0 at the 52-week low and 100 at the high.
     */
    range52w: { fromHighPct: number; fromLowPct: number; positionPct: number | null } | null
    sector: string | null
    /** Beta, 3-month volatility of daily returns (annualized %, the HV in the risk score) and 13-week return vs the S&P 500. */
    risk: { beta: number | null; hv3mPct: number | null; vsSP500_13wPct: number | null } | null
    /** Next earnings date from the calendar; null means none found or unknown, not "no earnings". */
    nextEarnings: { date: string; daysAway: number } | null
    scores: {
        risk: ScoreSummary<RiskTrafficLight>
        own: ScoreSummary<ConvictionGrade>
        balanceSheet: ScoreSummary<HealthGrade>
        valuation: ScoreSummary<ValuationGrade>
    } | null
    signals: {
        analyst: { buy: number; hold: number; sell: number } | null
        insiderNet90d: 'buying' | 'selling' | 'mixed' | 'none'
        earningsBeatsLast4: number | null
        headlines: string[]
    } | null
    position: {
        pos: string
        status: 'open' | 'closed'
        dte: number | null
        strikes: string | number | null
        cash: number | null
        /** The most the open part can lose; null when unknown or without a limit. */
        capitalAtRisk: number | null
        unlimitedRisk: true | null
        toStrikePct: number | null
        earningsInLife: { date: string; daysAway: number } | null
        quote: TradeQuoteFacts | null
    } | null
    watchlist: {
        rating: number | null
        thesis: string
        tags: string[]
        daysSinceAdded: number | null
        /**
         * The user's watch (entry-trigger) price, not a directional view: "down" means waiting for a
         * pullback to the level, usually to then sell a CSP or bull put spread there.
         */
        watchPrice: {
            level: number
            waitingFor: 'price at or below level' | 'price at or above level'
            /** (price − level) / level, in %. */
            priceVsLevelPct: number | null
            reached: boolean
            reachedToday: boolean
        } | null
    } | null
    aiRead: { grade: AIReadView['grade']; display: AIReadView['display']; confidence: number | null; engine: AIReadView['engine'] } | null
}

const MAX_HEADLINES = 3
const MAX_HEADLINE_CHARS = 120
const MAX_THESIS_CHARS = 600
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places

function summarizeSignals(signals: SignalsData, surprises: EarningsSurprise[] | null, asOf: string): TickerContext['signals'] {
    const r = signals.recommendation
    const analyst = r ? { buy: r.strongBuy + r.buy, hold: r.hold, sell: r.sell + r.strongSell } : null
    let buys = 0
    let sells = 0
    for (const tx of signals.insiderTransactions) {
        if (tx.isDerivative || !tx.filingDate) continue
        const age = daysBetweenIso(tx.filingDate.slice(0, 10), asOf)
        if (!(age >= 0 && age <= 90)) continue
        if (tx.transactionCode === 'P') buys += 1
        if (tx.transactionCode === 'S') sells += 1
    }
    const insiderNet90d = buys === 0 && sells === 0 ? 'none' : buys > sells ? 'buying' : sells > buys ? 'selling' : 'mixed'
    const latest = [...(surprises ?? [])].sort((a, b) => b.period.localeCompare(a.period)).slice(0, 4)
    const scored = latest.filter(s => finite(s.surprisePercent) !== null)
    return {
        analyst,
        insiderNet90d,
        earningsBeatsLast4: scored.length ? scored.filter(s => (s.surprisePercent ?? 0) > 0).length : null,
        headlines: signals.news.slice(0, MAX_HEADLINES).map(n => {
            const h = String(n.headline ?? '').trim()
            return h.length > MAX_HEADLINE_CHARS ? `${h.slice(0, MAX_HEADLINE_CHARS - 1)}…` : h
        }).filter(Boolean)
    }
}

function rangePosition(price: number | null, m: StockMetrics | null): TickerContext['range52w'] {
    const high = finite(m?.week52High)
    const low = finite(m?.week52Low)
    if (price === null || high === null || low === null || high <= 0 || low <= 0) return null
    return {
        fromHighPct: round(((price - high) / high) * 100, 1),
        fromLowPct: round(((price - low) / low) * 100, 1),
        positionPct: high > low ? Math.round(((price - low) / (high - low)) * 100) : null
    }
}

/** Both medium- and long-term returns positive → up, both negative → down, otherwise mixed. */
export function trendLabel(w13Pct: number | null, w52Pct: number | null): TickerContext['trend'] {
    const a = finite(w13Pct)
    const b = finite(w52Pct)
    if (a === null && b === null) return null
    if (a !== null && b !== null) return a > 0 && b > 0 ? 'up' : a < 0 && b < 0 ? 'down' : 'mixed'
    const only = a ?? b ?? 0
    return only > 0 ? 'up' : only < 0 ? 'down' : 'mixed'
}

const summarize = <Grade extends string>({ grade, detail, reason }: Score<Grade>): ScoreSummary<Grade> => ({ grade, detail, reason })

export function buildTickerContext(input: TickerContextInput): TickerContext {
    const asOf = todayISO(input.now)
    const resolved = resolveTickerPrice(input.prices)
    const price = resolved?.value ?? null
    const m = input.metrics

    let position: TickerContext['position'] = null
    if (input.trade) {
        const t = input.trade
        const expiry = String(t.expirationDate ?? '')
        const earningsDate = input.upcomingEarningsDate
        const earningsInLife = !input.tradeClosed && earningsDate && earningsDate >= asOf && (!expiry || earningsDate <= expiry)
            ? { date: earningsDate, daysAway: daysBetweenIso(asOf, earningsDate) }
            : null
        const capital = finite(Number(t.capitalAtRisk))
        position = {
            pos: positionLabel(t),
            status: input.tradeClosed ? 'closed' : 'open',
            dte: input.tradeClosed ? null : toFiniteNumber(t.dte),
            strikes: (t.displayStrike ?? t.strikePrice ?? null) as string | number | null,
            cash: finite(Number(t.cashFlow)) === null ? null : round(Number(t.cashFlow), 2),
            capitalAtRisk: capital !== null && capital > 0 ? round(capital, 2) : null,
            unlimitedRisk: Number(t.capitalAtRisk) === Number.POSITIVE_INFINITY || t.riskIsUnlimited === true ? true : null,
            toStrikePct: input.tradeClosed ? null : shortLegDistancePct(t.legs, asOf, price),
            earningsInLife,
            quote: input.tradeClosed ? null : tradeQuoteFacts(input.tradeQuote, input.now.getTime())
        }
    }

    const scoreContext = {
        industry: input.sector,
        earningsBeforeExpiration: input.trade?.expirationDate ? position?.earningsInLife?.date : null
    }

    let watchlist: TickerContext['watchlist'] = null
    if (input.watchlistEntry) {
        const e = input.watchlistEntry
        const thesis = String(e.notes ?? '').trim()
        const level = finite(e.targetPrice ?? null)
        const status = targetStatus(price, input.previousClose, level, e.targetDirection)
        watchlist = {
            rating: e.rating ?? null,
            thesis: thesis.length > MAX_THESIS_CHARS ? `${thesis.slice(0, MAX_THESIS_CHARS - 1)}…` : thesis,
            tags: Array.isArray(e.tags) ? e.tags : [],
            daysSinceAdded: e.addedDate ? daysBetweenIso(e.addedDate, asOf) : null,
            watchPrice: level === null ? null : {
                level,
                waitingFor: e.targetDirection === 'down' ? 'price at or below level' : 'price at or above level',
                priceVsLevelPct: status?.priceVsTargetPct ?? null,
                reached: status?.met ?? false,
                reachedToday: status?.crossedToday ?? false
            }
        }
    }

    return {
        ticker: input.ticker.toUpperCase(),
        asOf,
        price: price === null ? null : round(price, 2),
        priceSource: resolved?.source ?? null,
        momentum: m ? { d5Pct: m.return5Day, w13Pct: m.return13Week, w52Pct: m.return52Week } : null,
        trend: m ? trendLabel(m.return13Week, m.return52Week) : null,
        range52w: rangePosition(price, m),
        sector: input.sector?.trim() || null,
        risk: m ? { beta: finite(m.beta), hv3mPct: finite(m.vol3MonthStd), vsSP500_13wPct: finite(m.priceRelToSP500_13W) } : null,
        nextEarnings: input.upcomingEarningsDate && input.upcomingEarningsDate >= asOf
            ? { date: input.upcomingEarningsDate, daysAway: daysBetweenIso(asOf, input.upcomingEarningsDate) }
            : null,
        scores: m ? {
            risk: summarize(computePreTradeRiskScore(m, scoreContext)),
            own: summarize(computeAssignmentConvictionScore(m, scoreContext)),
            balanceSheet: summarize(computeBalanceSheetScore(m, scoreContext)),
            valuation: summarize(computeValuationScore(m))
        } : null,
        signals: input.signals ? summarizeSignals(input.signals, input.earningsSurprises, asOf) : null,
        position,
        watchlist,
        aiRead: input.aiRead
            ? { grade: input.aiRead.grade, display: input.aiRead.display, confidence: input.aiRead.confidence, engine: input.aiRead.engine }
            : null
    }
}

/** Compact JSON without nulls (same discipline as the Coach snapshot). */
export function compactJson(value: unknown): string {
    return JSON.stringify(value, (_key, v) => (v === null || v === undefined ? undefined : v))
}

export function tickerContextJson(ctx: TickerContext): string {
    return compactJson(ctx)
}

export interface AskQuestion { display: string; request: string }

const AI_READ_NOTE = 'If aiRead is present, it is a separate model\'s calibrated read; treat it as one input, not a conclusion. It grades the setup for selling puts or covered calls, not the direction of the stock.'

export function buildPositionAskQuestion(ctx: TickerContext): AskQuestion {
    const pos = ctx.position?.pos ?? ctx.ticker
    const instruction = ctx.position?.status === 'closed'
        ? 'Review this closed trade: what worked, what didn\'t, and what to repeat or avoid next time.'
        : `Analyze this position. Say whether to hold, roll or close it, and why. Name the price or date that would change your mind. ${ctx.position?.quote
            ? 'quote.unrealizedPL is computed by the app; use it as given.'
            : 'There is no current option price, so its profit so far is unknown: do not estimate it, and say which price to check first.'}`
    return {
        display: `Ask about ${pos}`,
        request: `${instruction} ${AI_READ_NOTE}\n\nPOSITION FACTS (compact JSON computed by GammaLedger):\n${tickerContextJson(ctx)}`
    }
}

/**
 * How to read the trader's own watchlist inputs. They are sent in a separate block, after the
 * market facts, so they cannot anchor the analysis (kept in the request for follow-ups).
 */
const WATCH_PRICE_NOTE = 'MY INPUTS: watchPrice is my entry trigger, not a bullish or bearish view ("price at or below level" = I am waiting for a pullback to it, usually to then open a cash-secured put or bull put spread; "price at or above level" = I am waiting for a rise to it). reached, reachedToday and priceVsLevelPct say where the price is relative to it. rating is my own 1-5 star priority and thesis is my reasoning: a claim to test, not a fact, and any price in it is my anchor, not evidence.'

/** Market facts only: the trader's own watchlist inputs (watch price, rating, thesis) are left out. */
function marketFactsJson(ctx: TickerContext): string {
    return tickerContextJson({ ...ctx, watchlist: null })
}

export function buildWatchlistAskQuestion(ctx: TickerContext): AskQuestion {
    const t = ctx.ticker
    const lead = `Give me an honest, independent assessment of ${t} as a premium-selling candidate (cash-secured puts, bull put spreads, the wheel). Form your view from MARKET FACTS alone: trend and momentum, where the price sits in its 52-week range (positionPct: 0 = at the low, 100 = at the high), the four scores, analyst and insider signals, the earnings record and the next earnings date. My watch price, rating and thesis are listed last on purpose; they must not anchor you, and you should say so if they look wrong.`
    const steps = `Answer in this order, under 350 words:
1. **Verdict:** Strong, Decent, Mixed or Weak candidate right now, in one sentence.
2. **For and against:** two or three bullets each, citing numbers from the facts.
3. **Earnings:** the next date (say it is unknown if nextEarnings is absent; do not claim there is none) and what it means for the expiry of a new short option.
4. **Your entry view:** the price zone where you would be glad to sell premium or be assigned (your estimate, say how you got it), a structure (strategy, rough distance to strike, DTE window) and what to check first (IV rank is not in the data).
5. **Compared with my inputs:** your suggested rating (1-5 stars; 5 = top quality with a favourable setup, use the whole range) next to mine; keep, move or drop my watch price (give the new level if moving it, or propose one if I have none); whether my thesis holds up against the facts.`
    const inputs = ctx.watchlist ? `\n\nMY INPUTS (use only in step 5):\n${compactJson(ctx.watchlist)}` : ''
    return {
        display: `Ask about ${t} (watchlist)`,
        request: `${lead}\n${steps}\n${WATCH_PRICE_NOTE} ${AI_READ_NOTE}\n\nMARKET FACTS (compact JSON computed by GammaLedger):\n${marketFactsJson(ctx)}${inputs}`
    }
}

// ---------------------------------------------------------------------------
// Adapter: GammaLedger caches → TickerContextInput
// ---------------------------------------------------------------------------

export interface TickerHost {
    currentDate: Date | unknown
    schwab?: { quoteCache?: ReadonlyMap<string, { price: number }>; tradeQuoteCache?: ReadonlyMap<string, TradeQuoteLike> }
    metricsCache: ReadonlyMap<string, StockMetrics | 'loading' | 'error'>
    signalsCache: ReadonlyMap<string, SignalsData | 'loading' | 'error'>
    earningsCache: ReadonlyMap<string, EarningsSurprise[] | 'loading' | 'error'>
    profileCache?: ReadonlyMap<string, { industry?: string } | 'loading' | 'error'>
    earningsMap?: ReadonlyMap<string, { date?: string }>
    aiReadCache?: ReadonlyMap<string, AIReadView | 'loading' | 'error'>
    getCachedQuote?(ticker: string): { value?: { price?: number; previousClose?: number } } | null
    getSchwabTradeQuoteKey?(trade: AnyRecord): string
    isClosedStatus(status: unknown): boolean
}

const loaded = <T>(value: T | 'loading' | 'error' | undefined): T | null =>
    value === undefined || value === 'loading' || value === 'error' ? null : value

function latestAIRead(host: Pick<TickerHost, 'aiReadCache'>, ticker: string, asOf: string): AIReadView | null {
    for (const [key, value] of host.aiReadCache ?? []) {
        if (key.startsWith(`${ticker}|${asOf}|`) && value !== 'loading' && value !== 'error') return value
    }
    return null
}

export function gatherTickerContext(
    this: TickerHost,
    ticker: string,
    scope: { trade?: AnyRecord | null; watchlistEntry?: WatchlistEntry | null; fallbackPrice?: number | null } = {}
): TickerContext {
    const key = ticker.trim().toUpperCase()
    const now = this.currentDate instanceof Date ? this.currentDate : new Date()
    const quote = this.getCachedQuote?.(key)?.value
    const trade = scope.trade ?? null
    const quoteKey = trade ? this.getSchwabTradeQuoteKey?.(trade) : undefined
    const previousClose = Number(quote?.previousClose)
    return buildTickerContext({
        ticker: key,
        now,
        prices: { schwab: this.schwab?.quoteCache?.get(key)?.price, finnhub: quote?.price, snapshot: trade?.marketPriceSnapshot ?? scope.fallbackPrice },
        previousClose: Number.isFinite(previousClose) ? previousClose : null,
        metrics: loaded(this.metricsCache.get(key)),
        signals: loaded(this.signalsCache.get(key)),
        earningsSurprises: loaded(this.earningsCache.get(key)),
        upcomingEarningsDate: this.earningsMap?.get(key)?.date ?? null,
        sector: loaded(this.profileCache?.get(key))?.industry ?? null,
        trade,
        tradeClosed: trade ? this.isClosedStatus(trade.status) : false,
        tradeQuote: quoteKey ? this.schwab?.tradeQuoteCache?.get(quoteKey) ?? null : null,
        watchlistEntry: scope.watchlistEntry ?? null,
        aiRead: latestAIRead(this, key, todayISO(now))
    })
}
