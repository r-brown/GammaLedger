// Portfolio statistics: realized and unrealized profit, returns, risk and results by ticker.

import { reusingResults, type ReuseContext } from '@calculations/reuse'
import type { DollarAmount } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import type { Stats, TickerPerformance, TickerPerformanceItem, RiskBand, CollateralConcentration } from '@types-gl/stats'
import type { LegRealizationSummary } from './leg-realization.js'
import { APP_CONFIG } from '@core/config.js'
import { summarizeTradeReturns } from './trade-returns.js'
import { buildTickerPLRows, type TickerPLInput } from './ticker-pl.js'
import type { calculateAssignmentStats } from './assignment-stats'

/** What valuing one position uses from the app. */
export interface ValuationContext {
    schwab?: {
        tradeQuoteCache: Map<string, { marketValue: number | null }>
    }
    getSchwabTradeQuoteKey(trade: EnrichedTrade): string
    summarizeLegRealization(trade: EnrichedTrade | null | undefined): LegRealizationSummary
    hasNetOpenOptionLegs(trade: EnrichedTrade): boolean
}

/** What these functions use from the app. */
interface StatsContext extends ReuseContext, ValuationContext {
    trades: EnrichedTrade[]
    // Status helpers
    isClosedStatus(status: string | null | undefined): boolean
    isActiveStatus(status: string | null | undefined): boolean
    isFullyRealizedTrade(trade: EnrichedTrade): boolean
    calculateRealizedPL(trade: EnrichedTrade | null | undefined): DollarAmount
    // Trade-shape predicates
    isWheelOrPmccTrade(trade: EnrichedTrade): boolean
    hasAssignedInventory(trade: EnrichedTrade): boolean
    // P&L helpers — implemented in pnl.ts, also present on this
    getCapitalAtRisk(trade: EnrichedTrade | null | undefined): DollarAmount
    // Self-references (class methods delegate to these module functions)
    calculateAssignmentStats(trades: EnrichedTrade[]): ReturnType<typeof calculateAssignmentStats>
    calculateTickerPerformance(trades: EnrichedTrade[]): TickerPerformance
}

function classifyShare(sharePct: number): RiskBand {
    const { TARGET_SHARE_PCT, CRITICAL_SHARE_PCT } = APP_CONFIG.RISK_RULES
    if (sharePct > CRITICAL_SHARE_PCT) return 'critical'
    if (sharePct > TARGET_SHARE_PCT) return 'high'
    return 'ok'
}

/**
 * The canonical per-ticker key. Every per-ticker aggregator MUST use this —
 * collateralByTicker and calculateTickerPerformance previously disagreed
 * (one uppercased and fell back to 'UNKNOWN', the other did neither), which
 * silently split the same ticker across two rows when their outputs were joined.
 */
export function normalizeTickerKey(value: unknown): string {
    return String(value ?? '').trim().toUpperCase() || 'UNKNOWN'
}

/** The trades sorted into the groups the statistics are about. A trade can be in more than one. */
interface TradeGroups {
    /** Fully realized for P&L: closed, expired, and assigned with no option exposure left. */
    closed: EnrichedTrade[]
    /** Active trades, and assigned wheel or PMCC trades with all their shares covered by calls. */
    open: EnrichedTrade[]
    /** The assigned part of `open`. */
    coveredAssigned: EnrichedTrade[]
    /** Uncovered or partly covered wheel and PMCC trades. They appear only in the Wheel/PMCC tracker. */
    awaitingCoverage: EnrichedTrade[]
    wheelPmcc: EnrichedTrade[]
}

const sum = <T>(items: Iterable<T>, value: (item: T) => number): number => {
    let total = 0
    for (const item of items) total += value(item)
    return total
}
const average = <T>(items: T[], value: (item: T) => number): number => items.length > 0 ? sum(items, value) / items.length : 0

function groupTrades(context: StatsContext): TradeGroups {
    const { trades } = context
    const isAwaiting = (trade: EnrichedTrade): boolean => trade.lifecycleStatus === 'awaiting_coverage'
    // hasAssignedInventory (event + shares still held), so fully-closed wheel cycles are not
    // counted as open. Assigned options never get explicit closing legs, so hasNetOpenOptionLegs
    // alone would let closed wheels slip through and inflate collateralAtRisk.
    const coveredAssigned = trades.filter(trade => context.hasAssignedInventory(trade)
        && context.isWheelOrPmccTrade(trade)
        && !isAwaiting(trade)
        && context.hasNetOpenOptionLegs(trade))
    const active = trades.filter(trade => context.isActiveStatus(trade.status) && !isAwaiting(trade))
    return {
        closed: trades.filter(trade => context.isFullyRealizedTrade(trade)),
        open: [...new Set([...active, ...coveredAssigned])],
        coveredAssigned,
        awaitingCoverage: trades.filter(isAwaiting),
        // Closed ones too: the tracker table shows them with its "Closed" filter.
        wheelPmcc: trades.filter(trade => context.isWheelOrPmccTrade(trade) || Boolean(trade.lifecycleMeta?.hasAssignmentEvent))
    }
}

/** Capital at risk where it is a positive amount, else 0. A loss without a limit has no amount. */
function finiteCapital(context: StatsContext, trade: EnrichedTrade): number {
    const capital = context.getCapitalAtRisk(trade)
    return Number.isFinite(capital) && capital > 0 ? capital : 0
}

const countUnlimitedRisk = (context: StatsContext, trades: EnrichedTrade[]): number =>
    trades.filter(trade => context.getCapitalAtRisk(trade) === Number.POSITIVE_INFINITY).length

/** Wins, losses and what they average. */
function summarizeOutcomes(closed: EnrichedTrade[], realizedPLOf: (trade: EnrichedTrade) => number) {
    const winning = closed.filter(trade => realizedPLOf(trade) > 0)
    const losing = closed.filter(trade => realizedPLOf(trade) < 0)
    const totalWins = sum(winning, realizedPLOf)
    const totalLosses = sum(losing, trade => Math.abs(realizedPLOf(trade)))
    const avgWin = average(winning, realizedPLOf)
    const avgLoss = Math.abs(average(losing, realizedPLOf))
    const winShare = closed.length > 0 ? winning.length / closed.length : 0
    const lossShare = closed.length > 0 ? losing.length / closed.length : 0
    const totalFees = sum(closed, trade => trade.totalFees)
    const grossExposure = totalFees + totalWins + totalLosses

    let profitFactor = 0
    if (totalLosses > 0) profitFactor = totalWins / totalLosses
    else if (totalWins > 0) profitFactor = Number.POSITIVE_INFINITY

    return {
        winRate: winShare * 100,
        wins: winning.length,
        losses: losing.length,
        profitFactor,
        totalFees,
        feeShareOfGross: grossExposure > 0 ? (totalFees / grossExposure) * 100 : 0,
        avgWinnerDays: average(winning, trade => trade.daysHeld),
        avgLoserDays: average(losing, trade => trade.daysHeld),
        avgDaysHeld: average(closed, trade => trade.daysHeld),
        avgWin,
        avgLoss,
        expectancy: (winShare * avgWin) - (lossShare * avgLoss)
    }
}

/**
 * Largest fall of the running total of realized P&L, day by day, over all trades — the
 * same dated amounts the performance chart draws, so a loss on part of an open trade counts.
 * Dollars are the primary metric: without an account-capital base,
 * percent-of-peak-P&L is not an equity drawdown and can read absurdly
 * large early in a track record. The percent is kept for existing
 * consumers (MCP context, AI agents) and shown as "% of peak" in the UI.
 */
function calculateDrawdown(realizations: Iterable<LegRealizationSummary>): { maxDrawdown: number; maxDrawdownDollars: number } {
    const byDate = new Map<string, number>()
    for (const realization of realizations) {
        for (const [date, amount] of realization.realizedByDate) {
            byDate.set(date, (byDate.get(date) ?? 0) + amount)
        }
    }
    let maxDrawdown = 0
    let maxDrawdownDollars = 0
    let peak = 0
    let running = 0
    for (const date of [...byDate.keys()].sort()) {
        running += byDate.get(date)!
        peak = Math.max(peak, running)
        const fall = Number((peak - running).toFixed(2))
        maxDrawdownDollars = Math.max(maxDrawdownDollars, fall)
        maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (fall / peak) * 100 : 0)
    }
    return { maxDrawdown, maxDrawdownDollars }
}

/** Yearly return on the capital used, and the ratios built on it. Trades without a finite capital have no return. */
function summarizeCapitalReturns(context: StatsContext, closed: EnrichedTrade[], realizedPLOf: (trade: EnrichedTrade) => number) {
    const measured = closed
        .map(trade => ({ capital: finiteCapital(context, trade), pl: realizedPLOf(trade), days: Math.max(1, trade.daysHeld) }))
        .filter(({ capital }) => capital > 0)
    // Each trade's yearly return, weighted by its capital-days. The held days cancel out of
    // the numerator, which leaves 365 × realized.
    const capitalDays = sum(measured, ({ capital, days }) => capital * days)
    const totalROI = capitalDays > 0 ? sum(measured, ({ pl }) => 365 * pl * 100) / capitalDays : 0
    const { sharpe, sortino, shocks } = summarizeTradeReturns(measured.map(({ capital, pl, days }) => ({ r: pl / capital, days })))
    const totalMaxRisk = sum(measured, ({ capital }) => capital)
    return {
        totalROI,
        annualizedROI: totalROI,
        totalInvestment: totalMaxRisk,
        totalMaxRisk,
        dailyReturns: shocks,
        sharpeRatio: sharpe,
        sortinoRatio: sortino
    }
}

/** Capital tied up in open positions, in total and by ticker, largest first. */
function summarizeCollateral(context: StatsContext, open: EnrichedTrade[]): { collateralAtRisk: number; collateralByTicker: CollateralConcentration[] } {
    const collateralAtRisk = sum(open, trade => finiteCapital(context, trade))
    const byTicker = new Map<string, number>()
    for (const trade of open) {
        const capital = finiteCapital(context, trade)
        if (capital === 0) continue
        const ticker = normalizeTickerKey(trade.ticker)
        byTicker.set(ticker, (byTicker.get(ticker) ?? 0) + capital)
    }
    const collateralByTicker = Array.from(byTicker, ([ticker, capital]) => {
        const share = capital / collateralAtRisk
        return { ticker, capital, share, band: classifyShare(share * 100) }
    }).sort((a, b) => b.capital - a.capital)
    return { collateralAtRisk, collateralByTicker }
}

/**
 * Data problems that silently distort P&L until the legs are corrected: closing legs without
 * an opening one, closes dated after expiration, and shares without a price.
 */
function findAnomalies(context: StatsContext, realizations: Map<EnrichedTrade, LegRealizationSummary>): Stats['realizationAnomalies'] {
    const tickersOf = (trades: EnrichedTrade[]): string[] => [...new Set(trades.map(trade => normalizeTickerKey(trade.ticker)))]
    // A $0 share purchase in any trade, open or closed, misstates its P&L.
    const unpriced = context.trades.filter(trade => Number(trade.unpricedShareLegs) > 0)
    const running = context.trades.filter(trade => !context.isClosedStatus(trade.status))
    return {
        orphanCloseGroups: sum(running, trade => realizations.get(trade)!.orphanCloseGroups),
        closeAfterExpiryLegs: sum(running, trade => realizations.get(trade)!.closeAfterExpiryLegs),
        tickers: tickersOf(running.filter(trade => {
            const { orphanCloseGroups, closeAfterExpiryLegs } = realizations.get(trade)!
            return orphanCloseGroups > 0 || closeAfterExpiryLegs > 0
        })),
        unpricedShareLegs: sum(unpriced, trade => Number(trade.unpricedShareLegs)),
        unpricedShareTickers: tickersOf(unpriced),
        assumedShareTickers: tickersOf(context.trades.filter(trade => Number(trade.assumedShareLegs) > 0))
    }
}

/** Market value of a trade's open options from Schwab, or null without a quote. */
function optionMarketValue(context: ValuationContext, trade: EnrichedTrade): number | null {
    const value = context.schwab?.tradeQuoteCache.get(context.getSchwabTradeQuoteKey(trade))?.marketValue
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Unrealized P&L of one open position: its whole P&L (trade.pl) less what is already realized,
 * plus the market value of its open options (long positive, short negative). trade.pl holds
 * the cash of those options, so without a quote a short option counts at full credit. A PMCC's
 * long calls are carried at cost in trade.pl until the quote, which covers them, replaces it.
 */
function unrealizedPLOf(context: ValuationContext, trade: EnrichedTrade, realization: LegRealizationSummary): number {
    const base = trade.pl - realization.realizedTotal
    const marketValue = optionMarketValue(context, trade)
    return marketValue === null ? base : base - (Number(trade.longCallCarryingValue) || 0) + marketValue
}

/**
 * True when a position is valued with real prices (live quote or user snapshot). Any other is
 * valued at raw cash flow, where open short options count at full credit, and the UI must say so.
 */
function isMarkedTrade(context: ValuationContext, trade: EnrichedTrade, realization: LegRealizationSummary): boolean {
    const source = trade.marketPriceSource
    const holdsShares = realization.openLots.some(lot => lot.type === 'STOCK')
    const sharesMarked = !holdsShares || (Boolean(source) && source !== 'fallback-strike')
    return sharesMarked && (!context.hasNetOpenOptionLegs(trade) || optionMarketValue(context, trade) !== null)
}

/** One open position valued the way the portfolio totals value it. */
export function valueOpenPosition(context: ValuationContext, trade: EnrichedTrade): { unrealizedPL: number; realizedPL: number; isMarked: boolean } {
    const realization = context.summarizeLegRealization(trade)
    return {
        unrealizedPL: unrealizedPLOf(context, trade, realization),
        realizedPL: realization.realizedTotal,
        isMarked: isMarkedTrade(context, trade, realization)
    }
}

function describeQuoteCoverage(positions: Array<{ trade: EnrichedTrade; isMarked: boolean }>): Stats['unrealizedQuoteCoverage'] {
    const unmarked = positions.filter(({ isMarked }) => !isMarked)
    const tickers = unmarked.map(({ trade }) => String(trade.ticker ?? '').trim().toUpperCase()).filter(Boolean)
    return {
        marked: positions.length - unmarked.length,
        total: positions.length,
        unmarkedTickers: [...new Set(tickers)].sort()
    }
}

export function calculateAdvancedStats(this: StatsContext): Stats {
    return reusingResults(this, () => computeStats.call(this))
}

function computeStats(this: StatsContext): Stats {
    const groups = groupTrades(this)
    const { closed, open, awaitingCoverage } = groups

    // calculateRealizedPL, not trade.pl: a trade that is not closed contributes only what its
    // finished contracts realized, never the cost of its shares or premiums from open legs.
    const realizedPLs = new Map(this.trades.map(trade => [trade, this.calculateRealizedPL(trade)]))
    const realizations = new Map(this.trades.map(trade => [trade, this.summarizeLegRealization(trade)]))
    const realizedPLOf = (trade: EnrichedTrade): number => realizedPLs.get(trade)!
    const closedTradesPL = sum(closed, realizedPLOf)

    // Trades that are not closed can hold realized P&L from finished contracts: an assigned
    // wheel's put credit and past calls, a PMCC's expired short calls, a completed roll.
    // Awaiting-coverage trades that are fully realized are already part of `closed`.
    const isCounted = new Set(closed)
    const openRealizedPLOf = (trade: EnrichedTrade): number => isCounted.has(trade) ? 0 : realizedPLOf(trade)
    const openRealizedPL = sum(open, realizedPLOf) + sum(awaitingCoverage, openRealizedPLOf)
    // Only assigned wheel and PMCC positions still running (see types/stats.ts). The dashboard
    // calls it "Wheel premium", so other realized amounts and gains on sold shares stay out.
    const wheelAssignedPremium = sum(groups.coveredAssigned, trade => realizations.get(trade)!.realizedCashFlow)

    const dividendsOfTrade = (trade: EnrichedTrade): number => realizations.get(trade)!.realizedDividends
    const closedDividendIncome = sum(closed, dividendsOfTrade)
    const openDividendIncome = sum(open, dividendsOfTrade)
        + sum(awaitingCoverage, trade => isCounted.has(trade) ? 0 : dividendsOfTrade(trade))

    const positions = [...open, ...awaitingCoverage].map(trade => ({
        trade,
        unrealizedPL: unrealizedPLOf(this, trade, realizations.get(trade)!),
        isMarked: isMarkedTrade(this, trade, realizations.get(trade)!)
    }))
    const { collateralAtRisk, collateralByTicker } = summarizeCollateral(this, open)

    // Per-ticker rows are BUCKETED from the values computed above — never
    // re-derived. That is what makes the ticker table's TOTAL row tie exactly
    // to realizedPL / unrealizedPL / collateralAtRisk (see ticker-pl.ts).
    const tickerPLInputs: TickerPLInput[] = [
        ...closed.map(trade => ({
            ticker: normalizeTickerKey(trade.ticker),
            closedPL: realizedPLOf(trade),
            dividends: dividendsOfTrade(trade),
            openRealizedPL: 0,
            unrealizedPL: 0,
            capitalAtRisk: 0,                 // closed: capital no longer committed
            capitalDeployed: finiteCapital(this, trade),
            isWin: realizedPLOf(trade) > 0,
            isLoss: realizedPLOf(trade) < 0,
            isClosed: true,
            isOpen: false,
            isMarked: false
        })),
        ...positions.map(({ trade, unrealizedPL, isMarked }, index) => {
            const isOpen = index < open.length
            const capital = isOpen ? finiteCapital(this, trade) : 0  // awaiting coverage: not in collateralAtRisk
            return {
                ticker: normalizeTickerKey(trade.ticker),
                closedPL: 0,
                dividends: isOpen || !isCounted.has(trade) ? dividendsOfTrade(trade) : 0,
                openRealizedPL: isOpen ? realizedPLOf(trade) : openRealizedPLOf(trade),
                unrealizedPL,
                capitalAtRisk: capital,
                capitalDeployed: capital,
                isWin: false,
                isLoss: false,
                isClosed: false,
                isOpen: true,
                isMarked
            }
        })
    ]

    const running = this.trades.filter(trade => !this.isClosedStatus(trade.status))
    const assignmentStats = this.calculateAssignmentStats(groups.wheelPmcc)

    return {
        totalTrades: this.trades.length,
        closedTrades: closed.length,
        activePositions: open.length,
        assignedPositions: assignmentStats.totalAssignments,
        awaitingCoveragePositions: awaitingCoverage.length,
        closedTradesList: closed,
        openTradesList: open,
        assignedTradesList: assignmentStats.assignments.map(entry => entry!.trade),
        assignmentStats,

        ...summarizeOutcomes(closed, realizedPLOf),
        ...summarizeCapitalReturns(this, closed, realizedPLOf),
        ...calculateDrawdown(realizations.values()),
        tickerPerformance: this.calculateTickerPerformance(closed),

        collateralAtRisk,
        collateralByTicker,
        // Their loss has no upper limit, so no amount can stand for them in the total above or in ROI.
        unlimitedRiskPositions: countUnlimitedRisk(this, open),
        unlimitedRiskClosedTrades: countUnlimitedRisk(this, closed),

        // Dashboard bridge: realizedPL = closedTradesPL + wheelAssignedPremium + openTradeRealizedPL.
        totalPL: closedTradesPL,
        closedTradesPL,
        wheelAssignedPremium,
        dividendIncome: closedDividendIncome + openDividendIncome,
        closedDividendIncome,
        openTradeRealizedPL: openRealizedPL - wheelAssignedPremium,
        realizedPL: closedTradesPL + openRealizedPL,
        unrealizedPL: sum(positions, ({ unrealizedPL }) => unrealizedPL),
        unrealizedQuoteCoverage: describeQuoteCoverage(positions),
        tickerPL: buildTickerPLRows(tickerPLInputs),

        // Cash booked on option contracts still open: collected but not yet earned.
        // Realized in full only if the contracts expire worthless.
        pendingPremium: parseFloat(sum(running, trade => realizations.get(trade)!.openCashFlow).toFixed(2)),
        realizationAnomalies: findAnomalies(this, realizations),
        // The app does not know what an option was worth at expiration, so these results are an assumption.
        assumedWorthlessTrades: [...realizations.values()].filter(realization => realization.expiredContracts > 0).length
    }
}

/** Per-ticker P&L performance summary over a list of closed trades. */
export function calculateTickerPerformance(
    this: StatsContext,
    trades: EnrichedTrade[] = []
): TickerPerformance {
    const map = new Map<string, TickerPerformanceItem>();

    trades.forEach(trade => {
        const ticker = normalizeTickerKey(trade.ticker);
        if (!map.has(ticker)) {
            map.set(ticker, {
                ticker,
                totalPL: 0,
                tradeCount: 0,
                wins: 0,
                losses: 0,
                avgPL: 0,
                winRate: 0
            });
        }

        const entry = map.get(ticker)!;
        const plValue = this.calculateRealizedPL(trade);
        entry.totalPL += plValue;
        entry.tradeCount += 1;
        if (plValue > 0) {
            entry.wins += 1;
        } else if (plValue < 0) {
            entry.losses += 1;
        }
    });

    const items: TickerPerformanceItem[] = Array.from(map.values())
        .map(entry => {
            const winRate = (entry.wins / entry.tradeCount) * 100;
            const avgPL = entry.totalPL / entry.tradeCount;
            return {
                ...entry,
                avgPL,
                winRate
            };
        })
        .sort((a, b) => Math.abs(b.totalPL) - Math.abs(a.totalPL));

    const maxMagnitude: DollarAmount = items.length ? Math.max(...items.map(item => Math.abs(item.totalPL))) : 0;

    return {
        items,
        maxMagnitude
    };
}
