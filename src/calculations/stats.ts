// src/calculations/stats.ts — Wave 3: Advanced stats, assignment and ticker performance.
// Uses the .call(this, …) delegation pattern.

import type { DollarAmount } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import type { TickerPerformance, TickerPerformanceItem, RiskBand, CollateralConcentration } from '@types-gl/stats'
import type { LegRealizationSummary } from './leg-realization.js'
import { APP_CONFIG } from '@core/config.js'
import { summarizeTradeReturns } from './trade-returns.js'
import { buildTickerPLRows, type TickerPLInput } from './ticker-pl.js'

/**
 * Minimum GammaLedger context surface required by stats calculations.
 * GammaLedger fulfils this interface at runtime via .call(this, …).
 * TODO Phase 3: replace with typed GammaLedger reference once src/index.ts is converted.
 *
 * NOTE: Several return types below use `unknown` for intermediate values
 * (e.g. leg wrappers) where the full type is defined in other modules that
 * would create circular imports at this stage.
 */
interface StatsContext {
    trades: EnrichedTrade[]
    schwab?: {
        tradeQuoteCache: Map<string, { marketValue: number | null }>
    }
    getSchwabTradeQuoteKey(trade: EnrichedTrade): string

    // Status helpers
    isClosedStatus(status: string | null | undefined): boolean
    isAssignedStatus(status: string | null | undefined): boolean
    isActiveStatus(status: string | null | undefined): boolean
    isFullyRealizedTrade(trade: EnrichedTrade): boolean
    calculateRealizedPL(trade: EnrichedTrade): DollarAmount
    summarizeLegRealization(trade: EnrichedTrade): LegRealizationSummary

    // Trade-shape predicates
    isWheelOrPmccTrade(trade: EnrichedTrade): boolean
    isPmccTrade(trade: EnrichedTrade): boolean
    hasAssignedInventory(trade: EnrichedTrade): boolean

    // Open-leg helpers
    hasNetOpenOptionLegs(trade: EnrichedTrade): boolean
    getNetOpenShortCalls(legs: NormalizedLeg[]): { contracts: number; details: unknown[] }

    // P&L helpers — implemented in pnl.ts, also present on this
    getCapitalAtRisk(trade: EnrichedTrade): DollarAmount
    computeWheelEffectiveCostBasis(trade: EnrichedTrade): { shares: number; assignmentCostBasis: number; effectiveCostBasis: number }

    // Self-references (class methods delegate to these module functions)
    calculateAssignmentStats(trades: EnrichedTrade[]): ReturnType<typeof calculateAssignmentStats>
    calculateTickerPerformance(trades: EnrichedTrade[]): TickerPerformance

    // Leg helpers
    getLegAction(leg: NormalizedLeg): string
    getLegSide(leg: NormalizedLeg): string
    getLegMultiplier(leg: NormalizedLeg): number
    calculateLegCashFlow(leg: NormalizedLeg): number

    // Date / format helpers
    parseDateValue(value: unknown): Date | null
    formatDate(dateString: string): string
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

// ---------------------------------------------------------------------------
// calculateAdvancedStats
// NOTE: The Stats interface in src/types/stats.ts has minor mismatches with
// the actual return shape:
//   - feeShareOfGross / grossExposure are returned but not in Stats
// These are acceptable in permissive mode (strictNullChecks: false).
// TODO Phase 5 strict: align Stats type with actual return.
// ---------------------------------------------------------------------------
export function calculateAdvancedStats(this: StatsContext) {
    // Fully-realized trades for P&L purposes: closed, expired, and assigned
    // trades whose option exposure has fully unwound (i.e. not promoted to
    // active via the wheel/PMCC active-short-calls path).
    const closedTrades = this.trades.filter(trade => this.isFullyRealizedTrade(trade));
    // Use hasAssignedInventory (event + shares still held) so fully-closed
    // wheel cycles aren't re-promoted into openTrades via assignedWithActiveOptions.
    // Assigned options never get explicit closing legs, so hasNetOpenOptionLegs
    // alone would let closed wheels slip through and inflate collateralAtRisk.
    const assignedTrades = this.trades.filter(trade => this.hasAssignedInventory(trade));
    // Awaiting-coverage trades (uncovered/partial wheel/PMCC) live only in the
    // Wheel/PMCC tracker — exclude from Active Trades and from "expired" buckets.
    let openTrades = this.trades.filter(trade =>
        this.isActiveStatus(trade.status) && trade.lifecycleStatus !== 'awaiting_coverage'
    );
    const awaitingCoverageTrades = this.trades.filter(trade => trade.lifecycleStatus === 'awaiting_coverage');
    const wheelPmccTrades = this.trades.filter(trade => {
        const isWheelPmcc = this.isWheelOrPmccTrade(trade);
        const meta = (trade as unknown as Record<string, unknown>).lifecycleMeta as { hasAssignmentEvent?: boolean } | undefined;
        const isAssigned = Boolean(meta?.hasAssignmentEvent);
        // Include all Wheel/PMCC and Assigned trades — closed ones are shown
        // when the user selects the "Closed" filter in the tracker table.
        return isWheelPmcc || isAssigned;
    });

    // Promote assigned wheel/PMCC trades to "open" only when coverage is full
    // (active short calls covering all assigned shares). Partial/uncovered are
    // routed to the Wheel/PMCC tracker via `awaitingCoverageTrades`.
    const assignedWithActiveOptions = assignedTrades.filter(trade =>
        this.isWheelOrPmccTrade(trade)
        && trade.lifecycleStatus !== 'awaiting_coverage'
        && this.hasNetOpenOptionLegs(trade)
    );
    openTrades = [...new Set([...openTrades, ...assignedWithActiveOptions])];

    // closedTrades is now the canonical set of realized trades (closed + expired
    // + assigned-without-active-options). Assigned trades with active short
    // calls remain promoted to openTrades and contribute to unrealizedPL.
    //
    // Use calculateRealizedPL (not trade.pl) so non-closed trades contribute
    // only realized option P&L from terminated contract groups — never the
    // stock-leg cost basis or premiums from still-open legs.
    const realizedPLByTrade = new Map<EnrichedTrade, number>();
    closedTrades.forEach(trade => realizedPLByTrade.set(trade, this.calculateRealizedPL(trade)));
    const realizedPLOf = (trade: EnrichedTrade): number => realizedPLByTrade.get(trade)!;

    const winningTrades = closedTrades.filter(trade => realizedPLOf(trade) > 0);
    const losingTrades = closedTrades.filter(trade => realizedPLOf(trade) < 0);

    const totalPL = closedTrades.reduce((sum, trade) => sum + realizedPLOf(trade), 0);

    const totalMaxRisk = closedTrades.reduce((sum, trade) => {
        const capital = this.getCapitalAtRisk(trade);
        return Number.isFinite(capital) && capital > 0 ? sum + capital : sum;
    }, 0);
    const winRate = closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : 0;

    const totalWins = winningTrades.reduce((sum, trade) => sum + Math.max(realizedPLOf(trade), 0), 0);
    const totalLosses = losingTrades.reduce((sum, trade) => sum + Math.abs(realizedPLOf(trade)), 0);
    let profitFactor = 0;
    if (totalLosses > 0) {
        profitFactor = totalWins / totalLosses;
    } else if (totalWins > 0) {
        profitFactor = Number.POSITIVE_INFINITY;
    }

    // Largest fall of the running total of realized P&L, day by day, over all trades — the
    // same dated amounts the performance chart draws, so a loss on part of an open trade counts.
    // Dollars are the primary metric: without an account-capital base,
    // percent-of-peak-P&L is not an equity drawdown and can read absurdly
    // large early in a track record. The percent is kept for existing
    // consumers (MCP context, AI agents) and shown as "% of peak" in the UI.
    const realizations = new Map(this.trades.map(trade => [trade, this.summarizeLegRealization(trade)]));
    const realizedByDate = new Map<string, number>();
    for (const realization of realizations.values()) {
        for (const [date, amount] of realization.realizedByDate) {
            realizedByDate.set(date, (realizedByDate.get(date) ?? 0) + amount);
        }
    }
    let maxDrawdown = 0;
    let maxDrawdownDollars = 0;
    let peak = 0;
    let cumulativePL = 0;
    for (const date of [...realizedByDate.keys()].sort()) {
        cumulativePL += realizedByDate.get(date)!;
        peak = Math.max(peak, cumulativePL);
        const drawdownDollars = Number((peak - cumulativePL).toFixed(2));
        maxDrawdownDollars = Math.max(maxDrawdownDollars, drawdownDollars);
        maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (drawdownDollars / peak) * 100 : 0);
    }

    // Calculate Total ROI (Annualized) using capital-days weighted average
    // This is the financially correct aggregation across trades of varying size and duration
    // Formula: Σ(trade_annualized_ROI × trade_weight) / Σ(trade_weight)
    // where trade_weight = collateral_used × days_held (capital-days at risk)
    // The held days cancel out of the numerator: 365 × realized.
    let capitalDays = 0;
    let annualized = 0;
    closedTrades.forEach(trade => {
        const capital = this.getCapitalAtRisk(trade);
        if (!Number.isFinite(capital) || !(capital > 0)) return;
        capitalDays += capital * Math.max(1, trade.daysHeld);
        annualized += 365 * realizedPLOf(trade) * 100;
    });
    const totalROI = capitalDays > 0 ? annualized / capitalDays : 0;

    // Keep avgDaysHeld for reference/other uses, annualizedROI is now same as totalROI
    const avgDaysHeld = closedTrades.length > 0 ? closedTrades.reduce((sum, trade) => sum + trade.daysHeld, 0) / closedTrades.length : 0;
    const annualizedROI = totalROI;

    const totalFees = closedTrades.reduce((sum, trade) => sum + trade.totalFees, 0);

    const grossExposure = totalFees + totalWins + totalLosses;
    const feeShareOfGross = grossExposure > 0 ? (totalFees / grossExposure) * 100 : 0;

    // Trades without a finite capital at risk have no return to measure.
    const { sharpe: sharpeRatio, sortino: sortinoRatio, shocks: dailyReturns } = summarizeTradeReturns(
        closedTrades
            .map(trade => ({ capital: this.getCapitalAtRisk(trade), pl: realizedPLOf(trade), days: Math.max(1, trade.daysHeld) }))
            .filter(({ capital }) => Number.isFinite(capital) && capital > 0)
            .map(({ capital, pl, days }) => ({ r: pl / capital, days })));

    const avgWinnerDays = winningTrades.length > 0
        ? winningTrades.reduce((sum, trade) => sum + trade.daysHeld, 0) / winningTrades.length
        : 0;

    const avgLoserDays = losingTrades.length > 0
        ? losingTrades.reduce((sum, trade) => sum + trade.daysHeld, 0) / losingTrades.length
        : 0;

    const tickerPerformance = this.calculateTickerPerformance(closedTrades);

    // Calculate new metrics for dashboard widgets
    // Collateral at Risk: Total capital tied up in open positions
    const collateralAtRisk = openTrades.reduce((sum, trade) => {
        const capital = this.getCapitalAtRisk(trade);
        return Number.isFinite(capital) && capital > 0 ? sum + capital : sum;
    }, 0);
    // Their loss has no upper limit, so no amount can stand for them in the total above or in ROI.
    const unlimitedRiskPositions = openTrades.filter(trade => this.getCapitalAtRisk(trade) === Number.POSITIVE_INFINITY).length;
    const unlimitedRiskClosedTrades = closedTrades.filter(trade => this.getCapitalAtRisk(trade) === Number.POSITIVE_INFINITY).length;

    const collateralByTickerMap = new Map<string, number>()
    for (const trade of openTrades) {
        const capital = this.getCapitalAtRisk(trade)
        if (!Number.isFinite(capital) || capital <= 0) continue
        const ticker = normalizeTickerKey((trade as { ticker?: unknown }).ticker)
        collateralByTickerMap.set(ticker, (collateralByTickerMap.get(ticker) ?? 0) + capital)
    }
    const collateralByTicker: CollateralConcentration[] = Array.from(collateralByTickerMap.entries())
        .map(([ticker, capital]) => {
            const share = capital / collateralAtRisk
            return { ticker, capital, share, band: classifyShare(share * 100) }
        })
        .sort((a, b) => b.capital - a.capital)

    // Non-closed trades (open/rolling/promoted-assigned) can hold realized
    // option P&L from terminated contract groups: an assigned wheel's CSP
    // credit and finished CC cycles, a PMCC's expired short calls, a rolling
    // CSP's completed roll cycles. Compute it once per trade so we can add it
    // to realizedPL and subtract it from the unrealizedPL contribution (it is
    // embedded in trade.pl either via the effectiveCostBasis reduction in the
    // priced branch or via raw cashFlow in the fallback — consistent either way).
    // Awaiting-coverage actives are included — see awaitingCoverageActives above.

    // Active awaiting-coverage trades (e.g. an uncovered PMCC whose earlier
    // short calls already terminated) are excluded from openTrades but can
    // still hold realized leg P&L. Fully-realized awaiting-coverage trades
    // (assigned wheels) are already inside closedTrades/totalPL — exclude
    // them here to avoid double counting.
    const awaitingCoverageActives = awaitingCoverageTrades.filter(
        trade => !this.isFullyRealizedTrade(trade));

    const openTradeRealizedPL = new Map<EnrichedTrade, number>();
    let openTradeRealizedPLTotal = 0;
    for (const trade of [...openTrades, ...awaitingCoverageActives]) {
        const realized = this.calculateRealizedPL(trade);
        openTradeRealizedPL.set(trade, realized);
        openTradeRealizedPLTotal += realized;
    }

    // Disclosure metrics over all non-closed trades:
    //   pendingPremium — net cash already booked on open option groups
    //     ("collected but not yet earned"): the number a premium seller
    //     watches. Realized in full only if the contracts expire worthless.
    //   realizationAnomalies — data-integrity flags from the realization
    //     engine (orphan closing legs / closes dated after expiration) that
    //     silently distort realized P&L until the leg data is corrected.
    let pendingPremium = 0;
    let anomalyOrphanGroups = 0;
    let anomalyCloseAfterExpiry = 0;
    const anomalyTickers = new Set<string>();
    // A $0 share purchase in any trade, open or closed, misstates its P&L.
    let unpricedShareLegs = 0;
    const unpricedShareTickers = new Set<string>();
    const assumedShareTickers = new Set<string>();
    for (const trade of this.trades) {
        if (Number(trade.assumedShareLegs) > 0) assumedShareTickers.add(normalizeTickerKey(trade.ticker));
        const unpriced = Number(trade.unpricedShareLegs) || 0;
        if (unpriced > 0) {
            unpricedShareLegs += unpriced;
            unpricedShareTickers.add(normalizeTickerKey(trade.ticker));
        }
    }
    for (const trade of this.trades) {
        if (this.isClosedStatus(trade.status)) continue;
        const realization = realizations.get(trade)!;
        pendingPremium += realization.openCashFlow;
        if (realization.orphanCloseGroups > 0 || realization.closeAfterExpiryLegs > 0) {
            anomalyOrphanGroups += realization.orphanCloseGroups;
            anomalyCloseAfterExpiry += realization.closeAfterExpiryLegs;
            anomalyTickers.add(normalizeTickerKey(trade.ticker));
        }
    }
    const realizationAnomalies = {
        orphanCloseGroups: anomalyOrphanGroups,
        closeAfterExpiryLegs: anomalyCloseAfterExpiry,
        tickers: Array.from(anomalyTickers),
        unpricedShareLegs,
        unpricedShareTickers: Array.from(unpricedShareTickers),
        assumedShareTickers: Array.from(assumedShareTickers)
    };

    // The app does not know what an option was worth at expiration, so these results are an assumption.
    const assumedWorthlessTrades = [...realizations.values()].filter(realization => realization.expiredContracts > 0).length;

    // wheelAssignedPremium stays scoped to in-flight assigned wheel/PMCC
    // positions (see types/stats.ts) — the dashboard renders it as
    // "Wheel premium", so the broader open-trade realized total must not
    // leak into it, and neither must the gains on sold shares.
    const wheelAssignedPremiumTotal = assignedWithActiveOptions.reduce(
        (sum, trade) => sum + realizations.get(trade)!.realizedCashFlow, 0);

    // Realized P&L inside open positions that is NOT wheel-assigned premium
    // (PMCC short-call cycles, rolling CSP cycles, expired legs of open
    // trades, partial closes, sold shares). Third term of the dashboard bridge:
    // realizedPL = closedTradesPL + wheelAssignedPremium + openTradeRealizedPL.
    const openTradeRealizedPLResidual = openTradeRealizedPLTotal - wheelAssignedPremiumTotal;

    // Realized P&L: closed/expired trades + realized option premiums from
    // terminated contract groups inside non-closed trades.
    const realizedPL = totalPL + openTradeRealizedPLTotal;

    // Unrealized P&L of one open position: its whole P&L (trade.pl) less what is already realized,
    // plus the market value of its open options (long positive, short negative). trade.pl holds
    // the cash of those options, so without a quote a short option counts at full credit. A PMCC's
    // long calls are carried at cost in trade.pl until the quote, which covers them, replaces it.
    const unrealizedPLOf = (trade: EnrichedTrade): number => {
        const base = trade.pl - realizations.get(trade)!.realizedTotal;
        const marketValue = this.schwab?.tradeQuoteCache.get(this.getSchwabTradeQuoteKey(trade))?.marketValue;
        if (typeof marketValue !== 'number' || !Number.isFinite(marketValue)) return base;
        return base - (Number(trade.longCallCarryingValue) || 0) + marketValue;
    };
    const unrealizedPL = [...openTrades, ...awaitingCoverageTrades]
        .reduce((sum, trade) => sum + unrealizedPLOf(trade), 0);

    // Quote coverage over the positions feeding unrealizedPL. A position is
    // "marked" when its value uses a real price (live quote or user snapshot);
    // everything else is valued at raw cashflow — open short options count at
    // full credit — which the UI must disclose next to the headline number.
    const unrealizedTrades = [...openTrades, ...awaitingCoverageTrades];
    const isMarkedTrade = (trade: EnrichedTrade): boolean => {
        const source = (trade as unknown as Record<string, unknown>).marketPriceSource;
        const holdsShares = realizations.get(trade)!.openLots.some(lot => lot.type === 'STOCK');
        const stockMarked = !holdsShares || (Boolean(source) && source !== 'fallback-strike');
        const optionMarketValue = this.schwab?.tradeQuoteCache.get(this.getSchwabTradeQuoteKey(trade))?.marketValue;
        const optionMarked = !this.hasNetOpenOptionLegs(trade)
            || (typeof optionMarketValue === 'number' && Number.isFinite(optionMarketValue));
        return stockMarked && optionMarked;
    };
    const markedTrades = unrealizedTrades.filter(isMarkedTrade);
    const unmarkedTickers = Array.from(new Set(
        unrealizedTrades
            .filter(trade => !markedTrades.includes(trade))
            .map(trade => String(trade.ticker ?? '').trim().toUpperCase())
            .filter(Boolean)
    )).sort();
    const unrealizedQuoteCoverage = {
        marked: markedTrades.length,
        total: unrealizedTrades.length,
        unmarkedTickers
    };

    // Per-ticker rows are BUCKETED from the values computed above — never
    // re-derived. That is what makes the ticker table's TOTAL row tie exactly
    // to realizedPL / unrealizedPL / collateralAtRisk (see ticker-pl.ts).
    const tickerPLInputs: TickerPLInput[] = []
    const finiteCapital = (trade: EnrichedTrade): number => {
        const capital = this.getCapitalAtRisk(trade)
        return Number.isFinite(capital) && capital > 0 ? capital : 0
    }

    for (const trade of closedTrades) {
        const realized = realizedPLOf(trade)
        tickerPLInputs.push({
            ticker: normalizeTickerKey(trade.ticker),
            closedPL: realized,
            openRealizedPL: 0,
            unrealizedPL: 0,
            capitalAtRisk: 0,                 // closed: capital no longer committed
            capitalDeployed: finiteCapital(trade),
            isWin: realized > 0,
            isLoss: realized < 0,
            isClosed: true,
            isOpen: false,
            isMarked: false,
        })
    }

    for (const trade of openTrades) {
        const adjustment = openTradeRealizedPL.get(trade)!
        const capital = finiteCapital(trade)
        tickerPLInputs.push({
            ticker: normalizeTickerKey(trade.ticker),
            closedPL: 0,
            openRealizedPL: adjustment,
            unrealizedPL: unrealizedPLOf(trade),
            capitalAtRisk: capital,
            capitalDeployed: capital,
            isWin: false,
            isLoss: false,
            isClosed: false,
            isOpen: true,
            isMarked: isMarkedTrade(trade),
        })
    }

    for (const trade of awaitingCoverageTrades) {
        const adjustment = openTradeRealizedPL.get(trade) ?? 0
        tickerPLInputs.push({
            ticker: normalizeTickerKey(trade.ticker),
            closedPL: 0,
            // Fully-realized awaiting-coverage trades already contributed their
            // realized leg P&L via closedTrades above — do not double count.
            openRealizedPL: this.isFullyRealizedTrade(trade) ? 0 : adjustment,
            unrealizedPL: unrealizedPLOf(trade),
            capitalAtRisk: 0,                 // not in stats.collateralAtRisk
            capitalDeployed: 0,
            isWin: false,
            isLoss: false,
            isClosed: false,
            isOpen: true,
            isMarked: isMarkedTrade(trade),
        })
    }

    const tickerPL = buildTickerPLRows(tickerPLInputs)

    // Calculate average win and average loss
    const avgWin: DollarAmount = winningTrades.length > 0
        ? winningTrades.reduce((sum, trade) => sum + realizedPLOf(trade), 0) / winningTrades.length
        : 0;
    const avgLoss: DollarAmount = losingTrades.length > 0
        ? Math.abs(losingTrades.reduce((sum, trade) => sum + realizedPLOf(trade), 0) / losingTrades.length)
        : 0;

    // Calculate expectancy: (Win Rate × Avg Win) - (Loss Rate × Avg Loss)
    const winRateDecimal = closedTrades.length > 0 ? winningTrades.length / closedTrades.length : 0;
    const lossRateDecimal = closedTrades.length > 0 ? losingTrades.length / closedTrades.length : 0;
    const expectancy: DollarAmount = (winRateDecimal * avgWin) - (lossRateDecimal * avgLoss);

    // Calculate assignment statistics
    const assignmentStats = this.calculateAssignmentStats(wheelPmccTrades);

    return {
        totalTrades: this.trades.length,
        totalPL,
        winRate,
        wins: winningTrades.length,
        losses: losingTrades.length,
        profitFactor,
        activePositions: openTrades.length,
        assignedPositions: assignmentStats.totalAssignments,
        awaitingCoveragePositions: awaitingCoverageTrades.length,
        totalROI,
        annualizedROI,
        maxDrawdown,
        maxDrawdownDollars,
        closedTrades: closedTrades.length,
        totalInvestment: totalMaxRisk,
        totalMaxRisk,
        closedTradesList: closedTrades,
        openTradesList: openTrades,
        assignedTradesList: assignmentStats.assignments.map(entry => entry!.trade),
        totalFees,
        feeShareOfGross,
        dailyReturns,
        sharpeRatio,
        sortinoRatio,
        avgWinnerDays,
        avgLoserDays,
        avgDaysHeld,
        tickerPerformance,
        collateralAtRisk,
        unlimitedRiskPositions,
        unlimitedRiskClosedTrades,
        closedTradesPL: totalPL,
        wheelAssignedPremium: wheelAssignedPremiumTotal,
        openTradeRealizedPL: openTradeRealizedPLResidual,
        collateralByTicker,
        tickerPL,
        realizedPL,
        unrealizedPL,
        unrealizedQuoteCoverage,
        pendingPremium: parseFloat(pendingPremium.toFixed(2)),
        realizationAnomalies,
        assumedWorthlessTrades,
        avgWin,
        avgLoss,
        expectancy,
        assignmentStats
    };
}

// ---------------------------------------------------------------------------
// calculateAssignmentStats
// NOTE: Return type is inferred — richer than AssignmentStats in types library.
// TODO Phase 5 strict: reconcile with src/types/stats.ts AssignmentStats.
// ---------------------------------------------------------------------------
export function calculateAssignmentStats(this: StatsContext, assignedTrades: EnrichedTrade[]) {
    const assignments = assignedTrades
        .map(trade => {
        // Everything in this table that is not a PMCC is treated as a wheel, also an assigned put
        // whose shares are booked in a trade of their own.
        const positionType = this.isPmccTrade(trade) ? 'pmcc' : 'wheel';

        const normalizedLegs = trade.legs.map(leg => {
            const type: string = leg.type;
            const action = this.getLegAction(leg);
            const side = this.getLegSide(leg);
            const executionDate = this.parseDateValue(leg.executionDate);
            const quantity = Math.abs(leg.quantity);
            const multiplier = this.getLegMultiplier(leg);
            const premium = leg.premium;

            return {
                leg,
                type,
                action,
                side,
                executionDate,
                quantity,
                multiplier,
                premium
            };
        });

        // Find ALL stock legs (not just the first one)
        const stockLegs = normalizedLegs.filter(item => item.type === 'STOCK' && item.action === 'BUY' && item.side === 'OPEN');
        const stockLegInfo = stockLegs[0]; // Keep first for compatibility with strike/date logic

        const stockDate = stockLegInfo?.executionDate || null;

        // Shares and their average price. Older files keep the price of assigned shares in `strike`;
        // `premium` comes first, or a covered call's strike would be read as the share price.
        const priceOf = (item: typeof normalizedLegs[number]): number => item.premium || Number(item.leg.strike) || 0;
        const boughtShares = stockLegs.reduce((sum, item) => sum + item.quantity * item.multiplier, 0);
        const pricedLegs = stockLegs.filter(item => priceOf(item) > 0);
        const pricedShares = pricedLegs.reduce((sum, item) => sum + item.quantity * item.multiplier, 0);
        const optionLeg = normalizedLegs.find(item => ['CALL', 'PUT'].includes(item.type) && item.quantity > 0);

        let shares = boughtShares || (optionLeg ? optionLeg.quantity * optionLeg.multiplier : 100);
        let assignmentStrike = pricedShares > 0
            ? pricedLegs.reduce((sum, item) => sum + priceOf(item) * item.quantity * item.multiplier, 0) / pricedShares
            : Number(trade.strikePrice) || 0;

        const premiumHistory: Array<{ date: string; amount: DollarAmount; label: string; category: string }> = [];
        const addPremiumEvent = (item: typeof normalizedLegs[number], amount: number, category: string): void => {
            const date = item.leg.executionDate;
            const type = item.type === 'CALL' ? 'Call' : 'Put';
            const label = `${this.formatDate(date)} · ${item.action === 'SELL' ? 'Sell' : 'Buy'} ${type} to ${item.side === 'OPEN' ? 'Open' : 'Close'}`;
            premiumHistory.push({ date, amount, label, category });
        };

        // Undated fills first. Dates are 'YYYY-MM-DD', so they sort as text.
        const chronologicalLegs = [...normalizedLegs].sort((a, b) => a.leg.executionDate < b.leg.executionDate ? -1 : a.leg.executionDate > b.leg.executionDate ? 1 : 0);

        let initialPutPremiumTotal = 0;
        let callPremiumNet = 0;
        let coveredCallSellCount = 0;
        let longCallCost = 0;
        let shortCallNet = 0;
        let pmccShortStrike = 0;
        let pmccSellCount = 0;

        const pmccLongCallLegs = positionType === 'pmcc'
            ? chronologicalLegs.filter(item => item.type === 'CALL' && item.action === 'BUY' && item.side === 'OPEN')
            : [];
        const longCallLegIds = new Set(pmccLongCallLegs.map(item => item.leg.id));
        // The one that runs longest, the first bought among equals.
        const primaryLongCall = [...pmccLongCallLegs].sort((a, b) => b.leg.expirationDate.localeCompare(a.leg.expirationDate))[0];
        const assignmentDateValue = (positionType === 'pmcc' ? primaryLongCall : stockLegInfo)?.leg.executionDate || trade.closedDate || null;

        chronologicalLegs.forEach(item => {
            if (!['PUT', 'CALL'].includes(item.type)) {
                return;
            }

            const cashFlow = this.calculateLegCashFlow(item.leg);
            if (cashFlow === 0) {
                return;
            }

            if (positionType === 'pmcc') {
                if (item.type !== 'CALL') return;
                if (longCallLegIds.has(item.leg.id)) {
                    longCallCost += Math.abs(cashFlow);
                    addPremiumEvent(item, cashFlow, 'LONG_CALL');
                    return;
                }
                shortCallNet += cashFlow;
                addPremiumEvent(item, cashFlow, 'CALL');
                if (item.action === 'SELL' && item.side === 'OPEN') {
                    pmccSellCount += item.quantity;
                    pmccShortStrike = Number(item.leg.strike);
                }
                return;
            }

            const occursBeforeOrOnAssignment = stockDate
                ? (!item.executionDate || item.executionDate <= stockDate)
                : true;

            const occursAfterAssignment = stockDate
                ? (!item.executionDate || item.executionDate >= stockDate)
                : true;

            if (item.type === 'PUT' && occursBeforeOrOnAssignment) {
                initialPutPremiumTotal += cashFlow;
                addPremiumEvent(item, cashFlow, 'PUT');
                return;
            }

            if (item.type === 'CALL' && occursAfterAssignment) {
                callPremiumNet += cashFlow;
                addPremiumEvent(item, cashFlow, 'CALL');

                if (item.action === 'SELL' && item.side === 'OPEN') coveredCallSellCount += item.quantity;
            }
        });

        if (pmccShortStrike && !stockLegInfo) assignmentStrike = pmccShortStrike;

        // What was paid for the shares (or a PMCC's long calls), and that less the premium collected.
        const totalPremiumCollected: DollarAmount = positionType === 'pmcc' ? shortCallNet : initialPutPremiumTotal + callPremiumNet;
        let assignmentCostBasis: DollarAmount = positionType === 'pmcc' ? longCallCost : assignmentStrike * shares;
        let effectiveCostBasis: DollarAmount = assignmentCostBasis > 0 ? assignmentCostBasis - totalPremiumCollected : 0;
        let costBasisPerShare: DollarAmount = effectiveCostBasis / shares;

        // While the position is open, the table shows what is left of it at its remaining cost.
        const held = this.isClosedStatus(trade.status) ? null : this.computeWheelEffectiveCostBasis(trade);
        if (held && held.shares > 0) {
            shares = held.shares;
            assignmentCostBasis = held.assignmentCostBasis;
            effectiveCostBasis = held.effectiveCostBasis;
            costBasisPerShare = effectiveCostBasis / shares;
        }

        // Calculate coverage: how many shares are covered by active short calls
        const shortCallInfo = this.getNetOpenShortCalls(trade.legs);
        const activeShortCalls = shortCallInfo.contracts;

        // Standard contract = 100 shares per contract
        const multiplier = 100;
        const coveredShares = activeShortCalls * multiplier;
        const uncoveredShares = Math.max(0, shares - coveredShares);

        // Coverage status: 'full', 'partial', 'none'
        let coverageStatus: 'full' | 'partial' | 'none' = 'none';
        if (coveredShares >= shares) {
            coverageStatus = 'full';
        } else if (coveredShares > 0 && coveredShares < shares) {
            coverageStatus = 'partial';
        }

        return {
            trade,
            positionType,
            strike: assignmentStrike,
            initialPutPremium: initialPutPremiumTotal,
            callPremium: positionType === 'pmcc' ? shortCallNet : callPremiumNet,
            longCallCost: positionType === 'pmcc' ? longCallCost : 0,
            premiumCollected: totalPremiumCollected,
            premiumHistory,
            coveredCallCount: positionType === 'pmcc' ? pmccSellCount : coveredCallSellCount,
            costBasisPerShare,
            effectiveCostBasis,
            shares,
            assignmentCostBasis,
            assignmentDate: assignmentDateValue,
            // Coverage tracking
            activeShortCalls,
            activeShortCallDetails: shortCallInfo.details,
            coveredShares,
            uncoveredShares,
            coverageStatus
        };
    })
        .filter(Boolean);

    const totalAssignments = assignments.filter(assignment => !this.isClosedStatus(assignment!.trade.status)).length;

    const totalPremiumCollectedNet = assignments.reduce((sum, assignment) => sum + assignment!.premiumCollected, 0);
    const totalCoveredCalls = assignments.reduce((sum, assignment) => sum + assignment!.coveredCallCount, 0);

    return {
        totalAssignments,
        totalPremiumCollected: totalPremiumCollectedNet,
        totalCoveredCalls,
        assignments
    };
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
