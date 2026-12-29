// Turns a trade into an item with nothing but the chosen fields. Privacy is enforced here.

import type { ShareFields } from '@core/schema'
import type { LegRealizationSummary } from '@calculations/leg-realization'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import { matchAssignments, matchCalledAwayCalls } from '@trades/assignment'
import { contractOf, isOption, isShort, legEvent, opens, sells } from '@trades/leg-events'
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

function findDeliveries(legs: NormalizedLeg[], keyOf: (leg: NormalizedLeg) => string): Deliveries {
    const { purchases, buybacks } = matchAssignments(legs, keyOf)
    const assigned = new Set([...buybacks, ...purchases.filter(purchase => purchase.explainedShares > 0).flatMap(purchase => purchase.legs)])
    const calledAway = new Set(matchCalledAwayCalls(legs, keyOf).deliveries)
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
function sharedPrice(fills: NormalizedLeg[], fields: ShareFields, strikes: number[], { assigned, calledAway }: Deliveries): number | undefined {
    const size = fills.reduce((sum, leg) => sum + sizeOf(leg), 0)
    const price = fills.reduce((sum, leg) => sum + priceOf(leg) * sizeOf(leg), 0) / size
    const [first] = fills
    if (!fields.prices || !Number.isFinite(price) || first.type === 'CASH') return undefined
    if (price === 0 && (opens(first) || !isOption(first))) return undefined
    if (first.type === 'STOCK') {
        if (fills.some(leg => leg.priceAssumed)) return undefined
        // Every fill counts: an average hides that one of its prices is a strike.
        const isStrike = (leg: NormalizedLeg) => leg.priceInferred || assigned.has(leg) || calledAway.has(leg)
            || strikes.some(strike => Math.abs(strike - priceOf(leg)) <= 0.01)
        if (!fields.strikes && fills.some(isStrike)) return undefined
    }
    return Number(price.toFixed(4))
}

const contractParts = (leg: NormalizedLeg, fields: ShareFields): Pick<SharedLeg, 'type' | 'strike' | 'expiration'> => ({
    type: TYPE_NAMES[leg.type] ?? 'shares',
    ...(fields.strikes && isOption(leg) && leg.strike ? { strike: leg.strike } : {}),
    ...(fields.strikes && isOption(leg) && leg.expirationDate ? { expiration: leg.expirationDate } : {})
})

/** Without the quantity, lines that look the same would only tell how many there were. */
const withoutRepeats = (legs: SharedLeg[], fields: ShareFields): SharedLeg[] => fields.quantity ? legs
    : legs.filter((leg, index) => legs.findIndex(other => JSON.stringify(other) === JSON.stringify(leg)) === index)

function sharedLegs(legs: NormalizedLeg[], fields: ShareFields, strikes: number[], deliveries: Deliveries): SharedLeg[] {
    const groups = new Map<string, NormalizedLeg[]>()
    for (const leg of legs) {
        const key = `${leg.orderType}|${actionOf(leg, deliveries)}|${contractOf(leg)}`
        groups.set(key, [...groups.get(key) ?? [], leg])
    }
    const shared = [...groups.values()].map((fills): SharedLeg => {
        const [first] = fills
        const action = actionOf(first, deliveries)
        const price = action === 'Assigned' || action === 'Called away' ? undefined : sharedPrice(fills, fields, strikes, deliveries)
        return {
            action,
            ...contractParts(first, fields),
            ...(price === undefined ? {} : { price }),
            ...(fields.quantity ? { quantity: Number(fills.reduce((sum, leg) => sum + sizeOf(leg), 0).toFixed(6)) } : {})
        }
    })
    return withoutRepeats(shared, fields)
}

/** What happened to a trade, before the hidden fields are taken out of the dates. */
interface History {
    legs: NormalizedLeg[]
    deliveries: Deliveries
    realization: LegRealizationSummary
    keyOf(leg: NormalizedLeg): string
}

/** Contracts that expired have no leg of their own, so they come from the matching of the lots. */
function expiredSteps(trade: EnrichedTrade, { legs, realization, keyOf }: History, fields: ShareFields): SharedStep[] {
    // An option assigned into another trade has no shares here that would show it.
    if (trade.status === 'Assigned' && !legs.some(leg => leg.type === 'STOCK')) return []
    const days = new Map<string, SharedLeg[]>()
    for (const { key, date, quantity } of realization.endedLots.filter(({ kind }) => kind === 'expired')) {
        const leg = legs.find(candidate => keyOf(candidate) === key)
        if (leg) days.set(date, [...days.get(date) ?? [], { action: 'Expired', ...contractParts(leg, fields), ...(fields.quantity ? { quantity } : {}) }])
    }
    // The user can also set the status by hand.
    if (!days.size && trade.status === 'Expired') days.set(trade.closedDate ?? '', [])
    return [...days].map(([date, ended]) => ({ what: 'Expired', date, legs: withoutRepeats(ended, fields) }))
}

/** What happened day by day, oldest first; legs without a date come last. */
function allSteps(trade: EnrichedTrade, history: History, fields: ShareFields): SharedStep[] {
    const { legs, deliveries } = history
    const strikes = legs.filter(isOption).map(leg => Number(leg.strike))
    const days = new Map<string, NormalizedLeg[]>()
    for (const leg of legs) days.set(leg.executionDate, [...days.get(leg.executionDate) ?? [], leg])
    const steps = [...days].map(([date, ofDay]): SharedStep => ({
        what: ofDay.some(leg => deliveries.calledAway.has(leg)) ? 'Called away'
            : EVENT_NAMES[legEvent(ofDay, ofDay.some(leg => deliveries.assigned.has(leg)))],
        date,
        legs: sharedLegs(ofDay, fields, strikes, deliveries)
    }))
    return [...steps, ...expiredSteps(trade, history, fields)].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
}

/** Contracts mostly end at their expiration, so the day they ended gives a hidden expiration away. */
function tellsExpiration({ what, date }: Pick<SharedStep, 'date'> & { what?: SharedStep['what'] }, legs: NormalizedLeg[]): boolean {
    return what === 'Expired' || what === 'Assigned' || what === 'Called away'
        || legs.some(leg => isOption(leg) && Boolean(date) && leg.expirationDate === date)
}

/**
 * Whether a part of the position ended and nothing took its place. Something took its place when a
 * contract of the same type and side was opened on that day or later. Options sold against shares, or
 * against a longer option, come and go while the position stays.
 */
function isPartlyClosed({ legs, realization, keyOf }: History): boolean {
    const { endedLots, openLots } = realization
    const holdsShares = openLots.some(lot => lot.type === 'STOCK')
    return endedLots.some(({ key, type, date, kind }) => {
        if (kind === 'orphan' || (holdsShares && type !== 'STOCK')) return false
        const opening = legs.find(leg => opens(leg) && (type === 'STOCK' ? leg.type === type : keyOf(leg) === key))
        if (!opening) return false
        const isBacked = isOption(opening) && isShort(opening) && openLots.some(lot => lot.type === type && lot.side === 'long' && lot.expiration > opening.expirationDate)
        if (isBacked) return false
        const openedOn = legs.filter(leg => opens(leg) && leg.type === opening.type && isShort(leg) === isShort(opening)).map(leg => leg.executionDate).sort()
        const first = openedOn[0], last = openedOn[openedOn.length - 1]
        return date > last || first === last
    })
}

function stateOf(trade: EnrichedTrade, finished: boolean, history: History): SharedTrade['state'] {
    if (finished) return trade.status === 'Expired' ? 'Expired' : 'Closed'
    // The journal also calls shares "Assigned" that were simply bought.
    const wasAssigned = history.deliveries.assigned.size > 0 || !history.legs.some(leg => leg.type === 'STOCK')
    if (trade.status === 'Assigned' && wasAssigned) return 'Assigned'
    return isPartlyClosed(history) ? 'Partly closed' : 'Open'
}

/** The result is wrong while the purchase price of some shares is missing: they count as bought for nothing. */
export const hasUnknownResult = (trade: EnrichedTrade): boolean => Number(trade.unpricedShareLegs) > 0

/** The item for a trade, or null when opinions are asked for without a question. */
export function createTradeItem(this: TradeItemContext, trade: EnrichedTrade, fields: ShareFields, words: TradeWords = {}): SharedTrade | SharedQuestion | null {
    const question = cleanText(words.question, LIMITS.question)
    if (words.question !== undefined && !question) return null
    const comment = cleanText(words.comment, LIMITS.comment)

    const finished = this.isClosedStatus(trade.status)
    const realization = this.summarizeLegRealization(trade)
    const { hasRealizedOptions, realizedStock, realizedDividends } = realization
    const hasTraded = hasRealizedOptions || realizedStock !== 0
    const legs = trade.legs.filter(leg => sizeOf(leg) > 0)
    const keyOf = (leg: NormalizedLeg) => this.buildLegLifecycleKey(leg)
    const history: History = { legs, deliveries: findDeliveries(legs, keyOf), realization, keyOf }
    const steps = allSteps(trade, history, fields)
    const showsDate = (step: Parameters<typeof tellsExpiration>[0]) => fields.dates && Boolean(step.date) && (fields.strikes || !tellsExpiration(step, legs))
    const ticker = cleanLine(trade.ticker, LIMITS.ticker), strategy = cleanLine(trade.strategy, LIMITS.strategy)

    const isUnlimited = !isFiniteRisk(toRiskValue(this.getPeakCapitalAtRisk(trade)))
    const showsReturn = fields.returnPct && !hasUnknownResult(trade) && finished && !isUnlimited && trade.roi !== null && Number.isFinite(trade.roi)
    const showsProfit = fields.profit && !hasUnknownResult(trade) && (finished || hasTraded || realizedDividends !== 0)
    // An option assigned into another trade has no closing day of its own to count to.
    const hasDays = fields.dates && trade.openedDate && (finished || trade.status !== 'Assigned' || legs.some(leg => leg.type === 'STOCK'))
        // The opening day and the days held give the closing day.
        && (!finished || showsDate({ what: steps[steps.length - 1]?.what, date: trade.closedDate ?? '' }))

    const parts = {
        version: ITEM_VERSION,
        ...(fields.contract && ticker ? { ticker } : {}),
        ...(fields.contract && strategy ? { strategy } : {}),
        state: stateOf(trade, finished, history),
        steps: steps.map(({ what, date, legs: shown }) => ({ what, ...(showsDate({ what, date }) ? { date } : {}), legs: shown })),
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
