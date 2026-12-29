// src/calculations/leg-realization.ts — realized and still open P&L of one trade, per fill.
// Uses the .call(this, …) delegation pattern.

import { reused, type ReuseContext } from '@calculations/reuse'
import type { EnrichedTrade } from '@types-gl/trade'
import type { LegSummary } from '@types-gl/leg-summary'
import type { NormalizedLeg } from '@types-gl/leg'
import { matchAssignments, matchCalledAwayCalls } from '@trades/assignment'
import { dividendsOf, sumDividends } from '@trades/dividends'
import { matchLots, type LotEnding, type LotFill, type OpenLot, type Realization } from './lots.js'

export interface LegRealizationSummary {
    /** Realized option P&L to date, cash settlement included. Shares are in realizedStock. */
    realizedCashFlow: number
    /** Realized P&L of sold shares. */
    realizedStock: number
    /** Dividends, realized in full on their payment date. */
    realizedDividends: number
    /** realizedCashFlow + realizedStock + realizedDividends. */
    realizedTotal: number
    /** True when any option contract has been closed, assigned, settled or has expired. */
    hasRealizedOptions: boolean
    /** Contracts that expired without a closing leg, counted as worthless. */
    expiredContracts: number
    /** 'YYYY-MM-DD' → everything realized that day: options, shares and dividends. Roll up to
     *  week/month via rollUpBuckets (@calculations/time-buckets). */
    realizedByDate: Map<string, number>
    /** The dividends inside realizedByDate, on the same days. */
    dividendsByDate: Map<string, number>
    /** Contracts and shares that are no longer held, and how each of them ended. */
    endedLots: Realization[]
    /** Contracts and shares still held, with the cash booked on them. */
    openLots: OpenLot[]
    /** True when at least one option contract is still open. */
    hasOpenGroups: boolean
    /**
     * Net cash already booked on open option contracts — "premium pending": realized in
     * full only if they expire worthless; buybacks and rolls will reduce it.
     */
    openCashFlow: number
    /** 'YYYY-MM-DD' (expiration date) → pending net cash of the open contracts. */
    openByExpiryDate: Map<string, number>
    /** Lifecycle keys of option contracts that are still open. */
    openGroupKeys: Set<string>
    /**
     * Data-integrity flags. orphanCloseGroups: contracts (or shares) with more closed than
     * opened — usually a closing leg with the wrong expiration, which realizes the debit
     * while its true credit stays pending. closeAfterExpiryLegs: BTC/STC legs executed after
     * their own recorded expiration (impossible — the expiration date is wrong).
     */
    orphanCloseGroups: number
    closeAfterExpiryLegs: number
}

export interface LegRealizationContext extends ReuseContext {
    readonly currentDate: Date
    isClosedStatus(status: unknown): boolean
    summarizeLegs(legs: unknown[]): LegSummary
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    calculateLegCashFlow(leg: Record<string, unknown>): number
}

const cents = (value: number): number => parseFloat(value.toFixed(2))
const day = (value: unknown): string => String(value ?? '').slice(0, 10)

/** Contracts paid out in cash: every open contract of that side at the settled strike. */
function settledContracts(settlement: LotFill & { strike: number }, options: Array<LotFill & { strike: number }>): LotEnding[] {
    const keys = new Set(options
        .filter(option => !(settlement.strike > 0) || Math.abs(option.strike - settlement.strike) <= 0.01)
        .map(option => option.key))
    return [...keys].map(key => ({
        key, side: settlement.order === 'STC' ? 'long' : 'short', quantity: settlement.quantity, date: settlement.date, kind: 'assigned'
    }))
}

/**
 * Splits a trade into what is realized and what is still open, contract by contract and first
 * in, first out (see lots.ts). Closing half of a position realizes that half at once, on the
 * day of the closing fill. Contracts also end by assignment, by being called away, by cash
 * settlement and by expiration; whatever a closed trade still holds is realized with it, so
 * the dates of a closed trade add up to trade.pl.
 *
 * Amounts without any usable date count in the totals but not in realizedByDate.
 */
export function summarizeLegRealization(
    this: LegRealizationContext,
    trade: EnrichedTrade | null | undefined
): LegRealizationSummary {
    return reused(this, 'realization', trade, () => computeRealization.call(this, trade))
}

function computeRealization(this: LegRealizationContext, trade: EnrichedTrade | null | undefined): LegRealizationSummary {
    const result: LegRealizationSummary = {
        realizedCashFlow: 0,
        realizedStock: 0,
        realizedDividends: 0,
        realizedTotal: 0,
        hasRealizedOptions: false,
        expiredContracts: 0,
        realizedByDate: new Map<string, number>(),
        dividendsByDate: new Map<string, number>(),
        endedLots: [],
        openLots: [],
        hasOpenGroups: false,
        openCashFlow: 0,
        openByExpiryDate: new Map<string, number>(),
        openGroupKeys: new Set<string>(),
        orphanCloseGroups: 0,
        closeAfterExpiryLegs: 0
    }
    if (!trade || !Array.isArray(trade.legs)) return result
    const legs = this.summarizeLegs(trade.legs).legs
    const keyOf = (leg: NormalizedLeg) => this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>)

    const options: Array<LotFill & { strike: number }> = []
    const settlements: Array<LotFill & { strike: number }> = []
    const shares: LotFill[] = []
    for (const normalized of legs) {
        const leg = normalized as unknown as Record<string, unknown>
        const type: string = normalized.type
        const isOption = type === 'CALL' || type === 'PUT'
        const cash = this.calculateLegCashFlow(leg)
        const quantity = Math.abs(normalized.quantity)
        const fill = {
            key: isOption ? keyOf(normalized) : type,
            type: isOption ? type : 'STOCK',
            order: normalized.orderType,
            quantity: isOption || type === 'CASH' ? quantity : quantity * normalized.multiplier,
            cash,
            date: day(leg.executionDate),
            expiration: isOption ? day(leg.expirationDate) : '',
            strike: Number(leg.strike)
        } as LotFill & { strike: number }
        if (type === 'CASH') settlements.push(fill)
        else if (isOption) options.push(fill)
        else shares.push(fill)
        if (isOption && (fill.order === 'BTC' || fill.order === 'STC') && fill.expiration && fill.date > fill.expiration) {
            result.closeAfterExpiryLegs += 1
        }
    }

    const endings: LotEnding[] = settlements.flatMap(settlement => settledContracts(settlement, options))
    if (shares.length) {
        const assigned = matchAssignments(legs, keyOf)
        const calledAway = matchCalledAwayCalls(legs, keyOf)
        for (const { contracts, dates } of [assigned, calledAway]) {
            for (const [key, quantity] of contracts) {
                const expiration = options.find(option => option.key === key)?.expiration ?? ''
                const booked = dates.get(key) ?? ''
                // The shares can be booked days after the contract ended at its expiration.
                const date = booked && (!expiration || booked < expiration) ? booked : expiration
                endings.push({ key, side: 'short', quantity, date, kind: 'assigned' })
            }
        }
    }

    const closedOn = day(trade.closedDate) || day(trade.openedDate)
    // An assigned option whose shares are kept in another trade is finished as well.
    const finished = this.isClosedStatus(trade.status)
        || (!shares.length && String(trade.status ?? '').trim().toLowerCase() === 'assigned')
    const { realized, open } = matchLots([...options, ...shares], endings, {
        now: this.currentDate,
        closedOn: finished ? closedOn : undefined
    })

    const lastFill = [...options, ...shares].reduce((last, fill) => (fill.date > last ? fill.date : last), '')
    const book = (date: string, amount: number, byDate = result.realizedByDate) => {
        const on = date || closedOn || lastFill
        if (on) byDate.set(on, (byDate.get(on) ?? 0) + amount)
    }
    const orphans = new Set<string>()
    let optionTotal = 0
    let stockTotal = 0
    for (const { key, type, quantity, amount, date, kind } of realized) {
        if (type === 'STOCK') stockTotal += amount
        else {
            optionTotal += amount
            result.hasRealizedOptions = true
        }
        if (kind === 'expired') result.expiredContracts += quantity
        if (kind === 'orphan' && quantity > 0) orphans.add(key)
        book(date, amount)
    }
    for (const { cash, date } of settlements) {
        optionTotal += cash
        result.hasRealizedOptions = true
        book(date, cash)
    }

    const dividends = dividendsOf(trade)
    for (const { date, amount } of dividends) {
        book(date, amount)
        book(date, amount, result.dividendsByDate)
    }

    let openTotal = 0
    for (const lot of open) {
        if (lot.type === 'STOCK') continue
        openTotal += lot.cash
        result.openGroupKeys.add(lot.key)
        const expiry = lot.expiration || lot.date
        if (expiry) result.openByExpiryDate.set(expiry, (result.openByExpiryDate.get(expiry) ?? 0) + lot.cash)
    }

    result.realizedCashFlow = cents(optionTotal)
    result.realizedStock = cents(stockTotal)
    result.realizedDividends = sumDividends(dividends)
    result.realizedTotal = cents(optionTotal + stockTotal + result.realizedDividends)
    result.endedLots = realized
    result.openLots = open
    result.openCashFlow = cents(openTotal)
    result.hasOpenGroups = result.openGroupKeys.size > 0
    result.orphanCloseGroups = orphans.size
    return result
}
