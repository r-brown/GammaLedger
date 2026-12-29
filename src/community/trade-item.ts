// Turns a trade into an item with nothing but the chosen fields. Privacy is enforced here.

import type { ShareFields } from '@core/schema'
import type { LegRealizationSummary } from '@calculations/leg-realization'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import { matchAssignments, matchCalledAwayCalls } from '@trades/assignment'
import { contractOf, isOption, legEvent, opens, sells } from '@trades/leg-events'
import { isFiniteRisk, toRiskValue } from '@trades/risk'
import { ITEM_VERSION, LIMITS, type SharedLeg, type SharedQuestion, type SharedStep, type SharedTrade } from './shared-item'
import { cleanLine, cleanText } from './text'

/** Dollars, contract count and fees show how large an account is, so they start switched off. */
export const DEFAULT_SHARE_FIELDS: Readonly<ShareFields> = Object.freeze({
    contract: true, strikes: true, prices: true, dates: true, returnPct: true, profit: false, quantity: false, fees: false
})

export interface TradeItemContext {
    buildLegLifecycleKey(leg: NormalizedLeg): string
    calculateRealizedPL(trade: EnrichedTrade): number
    getPeakCapitalAtRisk(trade: EnrichedTrade): number
    isClosedStatus(status: unknown): boolean
    summarizeLegRealization(trade: EnrichedTrade): LegRealizationSummary
}

export interface TradeWords {
    comment?: string
    /** Set when opinions are asked for. An empty question makes no item. */
    question?: string
}

/** The legs that ended contracts by assignment, and those that delivered shares. */
interface Deliveries { assigned: ReadonlySet<NormalizedLeg>; calledAway: ReadonlySet<NormalizedLeg> }

const EVENT_NAMES = {
    opened: 'Opened', closed: 'Closed', rolled: 'Rolled', assigned: 'Assigned', 'opened and closed': 'Opened and closed'
} as const
const TYPE_NAMES: Record<string, SharedLeg['type']> = { PUT: 'put', CALL: 'call', STOCK: 'shares', CASH: 'cash settlement' }

const priceOf = (leg: NormalizedLeg): number => Math.abs(leg.premium) || (leg.type === 'STOCK' ? Number(leg.strike) || 0 : 0)
const sizeOf = (leg: NormalizedLeg): number => Math.abs(leg.quantity) * (leg.type === 'STOCK' ? leg.multiplier : 1)

function findDeliveries(context: TradeItemContext, legs: NormalizedLeg[]): Deliveries {
    const keyOf = (leg: NormalizedLeg) => context.buildLegLifecycleKey(leg)
    const assigned = new Set(matchAssignments(legs, keyOf).purchases.filter(purchase => purchase.explainedShares > 0).flatMap(purchase => purchase.legs))
    const called = matchCalledAwayCalls(legs, keyOf).contracts
    const strikes = legs.filter(leg => leg.type === 'CALL' && called.has(keyOf(leg))).map(leg => Number(leg.strike))
    const calledAway = new Set(legs.filter(leg => leg.type === 'STOCK' && leg.orderType === 'STC'
        && strikes.some(strike => Math.abs(strike - priceOf(leg)) <= 0.01)))
    for (const leg of legs.filter(({ isAssignment }) => isAssignment)) {
        const isDelivery = leg.type === 'CALL' || (leg.type === 'STOCK' && sells(leg))
        ;(isDelivery ? calledAway : assigned).add(leg)
    }
    return { assigned, calledAway }
}

function actionOf(leg: NormalizedLeg, { assigned, calledAway }: Deliveries): SharedLeg['action'] {
    // A contract that ended by assignment is booked as closed for nothing.
    if (isOption(leg) && !opens(leg) && !leg.premium) {
        if (assigned.has(leg)) return 'Assigned'
        if (calledAway.has(leg)) return 'Called away'
    }
    if (leg.orderType === 'BTC') return 'Bought back'
    return sells(leg) ? 'Sold' : 'Bought'
}

/** The average price of the fills, or undefined where the app does not know it or it would reveal a hidden strike. */
function sharedPrice(fills: NormalizedLeg[], fields: ShareFields, strikes: number[]): number | undefined {
    const size = fills.reduce((sum, leg) => sum + sizeOf(leg), 0)
    const price = fills.reduce((sum, leg) => sum + priceOf(leg) * sizeOf(leg), 0) / size
    const [first] = fills
    if (!fields.prices || !Number.isFinite(price) || first.type === 'CASH') return undefined
    if (price === 0 && (opens(first) || !isOption(first))) return undefined
    if (first.type === 'STOCK') {
        if (fills.some(leg => leg.priceAssumed)) return undefined
        const isStrike = fills.some(leg => leg.priceInferred) || strikes.some(strike => Math.abs(strike - price) <= 0.01)
        if (isStrike && !fields.strikes) return undefined
    }
    return Number(price.toFixed(4))
}

function sharedLegs(legs: NormalizedLeg[], fields: ShareFields, strikes: number[], deliveries: Deliveries): SharedLeg[] {
    const groups = new Map<string, NormalizedLeg[]>()
    for (const leg of legs) {
        const key = `${leg.orderType}|${actionOf(leg, deliveries)}|${contractOf(leg)}`
        groups.set(key, [...groups.get(key) ?? [], leg])
    }
    const shared = [...groups.values()].map((fills): SharedLeg => {
        const [first] = fills
        const action = actionOf(first, deliveries)
        const price = action === 'Assigned' || action === 'Called away' ? undefined : sharedPrice(fills, fields, strikes)
        return {
            action,
            type: TYPE_NAMES[first.type] ?? 'shares',
            ...(fields.strikes && isOption(first) && first.strike ? { strike: first.strike } : {}),
            ...(fields.strikes && isOption(first) && first.expirationDate ? { expiration: first.expirationDate } : {}),
            ...(price === undefined ? {} : { price }),
            ...(fields.quantity ? { quantity: Number(fills.reduce((sum, leg) => sum + sizeOf(leg), 0).toFixed(6)) } : {})
        }
    })
    if (fields.quantity) return shared
    // Lines that look the same only tell how many there were.
    return shared.filter((leg, index) => shared.findIndex(other => JSON.stringify(other) === JSON.stringify(leg)) === index)
}

/** The legs day by day, oldest first; legs without a date come last. */
function sharedSteps(context: TradeItemContext, trade: EnrichedTrade, fields: ShareFields): SharedStep[] {
    const legs = trade.legs.filter(leg => sizeOf(leg) > 0)
    const deliveries = findDeliveries(context, legs)
    const strikes = legs.filter(isOption).map(leg => Number(leg.strike))
    const days = new Map<string, NormalizedLeg[]>()
    for (const leg of legs) days.set(leg.executionDate, [...days.get(leg.executionDate) ?? [], leg])
    const steps = [...days].sort(([a], [b]) => (a || '9999').localeCompare(b || '9999')).map(([date, ofDay]): SharedStep => ({
        what: ofDay.some(leg => deliveries.calledAway.has(leg)) ? 'Called away'
            : EVENT_NAMES[legEvent(ofDay, ofDay.some(leg => deliveries.assigned.has(leg)))],
        ...(fields.dates && date ? { date } : {}),
        legs: sharedLegs(ofDay, fields, strikes, deliveries)
    }))
    if (trade.status === 'Expired') {
        steps.push({ what: 'Expired', ...(fields.dates && trade.closedDate ? { date: trade.closedDate } : {}), legs: [] })
    }
    return steps
}

function stateOf(trade: EnrichedTrade, finished: boolean, hasRealized: boolean, steps: SharedStep[]): SharedTrade['state'] {
    if (finished) return trade.status === 'Expired' ? 'Expired' : 'Closed'
    if (trade.status === 'Assigned') return 'Assigned'
    // The old contract of a roll is finished, but the position goes on in full.
    const goesOn = steps.some(({ what }) => what === 'Rolled' || what === 'Assigned')
    return hasRealized && !goesOn ? 'Partly closed' : 'Open'
}

/** The item for a trade, or null when opinions are asked for without a question. */
export function createTradeItem(this: TradeItemContext, trade: EnrichedTrade, fields: ShareFields, words: TradeWords = {}): SharedTrade | SharedQuestion | null {
    const question = cleanText(words.question, LIMITS.question)
    if (words.question !== undefined && !question) return null
    const comment = cleanText(words.comment, LIMITS.comment)

    const finished = this.isClosedStatus(trade.status)
    const { hasRealizedOptions, realizedStock, realizedDividends } = this.summarizeLegRealization(trade)
    const hasTraded = hasRealizedOptions || realizedStock !== 0
    const steps = sharedSteps(this, trade, fields)
    const ticker = cleanLine(trade.ticker, LIMITS.ticker), strategy = cleanLine(trade.strategy, LIMITS.strategy)

    const isUnlimited = !isFiniteRisk(toRiskValue(this.getPeakCapitalAtRisk(trade)))
    const showsReturn = fields.returnPct && finished && !isUnlimited && trade.roi !== null && Number.isFinite(trade.roi)
    const showsProfit = fields.profit && (finished || hasTraded || realizedDividends !== 0)
    // An option assigned into another trade has no closing day of its own to count to.
    const hasDays = fields.dates && trade.openedDate && (finished || trade.status !== 'Assigned' || trade.legs.some(leg => leg.type === 'STOCK'))

    const parts = {
        version: ITEM_VERSION,
        ...(fields.contract && ticker ? { ticker } : {}),
        ...(fields.contract && strategy ? { strategy } : {}),
        state: stateOf(trade, finished, hasTraded, steps),
        steps,
        ...(hasDays ? { daysHeld: trade.daysHeld } : {}),
        ...(showsReturn ? { returnPct: Number(trade.roi) } : {}),
        ...(fields.returnPct && isUnlimited ? { unlimitedRisk: true as const } : {}),
        ...(showsProfit ? {
            profit: { amount: this.calculateRealizedPL(trade), soFar: !finished, ...(realizedDividends ? { dividends: realizedDividends } : {}) }
        } : {}),
        ...(realizedDividends && (showsReturn || showsProfit) ? { withDividends: true as const } : {}),
        ...(fields.fees ? { fees: trade.totalFees } : {})
    } satisfies Omit<SharedTrade, 'kind'>
    return question ? { ...parts, kind: 'question', question } : { ...parts, kind: 'trade', ...(comment ? { comment } : {}) }
}
