// src/calculations/leg-realization.ts — leg-level realization of option P&L.
// Uses the .call(this, …) delegation pattern.

import type { EnrichedTrade } from '@types-gl/trade'
import type { LegSummary } from '@types-gl/leg-summary'
import { matchAssignments } from '@trades/assignment'

export interface LegRealizationSummary {
    /** Total realized option P&L to date (terminated contract groups only). */
    realizedCashFlow: number
    /** 'YYYY-MM-DD' → realized option P&L attributed to the date each contract
     *  group terminated. Roll up to week/month via rollUpBuckets (@calculations/time-buckets). */
    realizedByDate: Map<string, number>
    /** True when at least one contract group is still open (not terminated). */
    hasOpenGroups: boolean
    /**
     * Net cash flow already booked on open (non-terminated) option groups —
     * "premium pending": realized in full only if the contracts expire
     * worthless; buybacks and rolls will reduce it.
     */
    openCashFlow: number
    /** 'YYYY-MM-DD' (expiration date) → pending net cash flow of open groups.
     *  Date-keyed so weekly expirations bucket correctly. */
    openByExpiryDate: Map<string, number>
    /** Lifecycle keys for option groups that are still economically open. */
    openGroupKeys: Set<string>
    /**
     * Data-integrity flags. orphanCloseGroups: groups with more closing than
     * opening contracts (netOpen < 0) — usually a closing leg keyed to the
     * wrong expiration, which realizes the debit while its true credit stays
     * pending. closeAfterExpiryLegs: BTC/STC legs executed after their own
     * recorded expiration (impossible — the expiration date is wrong).
     */
    orphanCloseGroups: number
    closeAfterExpiryLegs: number
}

export interface LegRealizationContext {
    readonly currentDate: Date
    isClosedStatus(status: unknown): boolean
    summarizeLegs(legs: unknown[]): LegSummary
    getNormalizedLegOrderType(leg: Record<string, unknown>): string
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    calculateLegCashFlow(leg: Record<string, unknown>): number
    parseDateValue(value: unknown): Date | null
}

/**
 * Leg-level realization: an option leg's P&L is realized when its contract
 * group terminates. A contract group is all CALL/PUT legs sharing the
 * buildLegLifecycleKey (type|strike|expiration|multiplier). A group is
 * terminated when any of:
 *   1. the trade is Closed/Expired (everything is realized — keeps closed
 *      trades byte-identical to trade.pl accounting),
 *   2. net open quantity (STO/BTO minus BTC/STC) <= 0,
 *   3. expiration passed (21:00 UTC market-close cutoff),
 *   4. share purchases account for all of the group's net-open short PUT
 *      contracts (early assignment, see matchAssignedPuts; puts sold later
 *      and short CALLs stay open so an in-flight wheel is not realized
 *      prematurely).
 *
 * Termination-date attribution: a terminated group's NET P&L lands on the
 * date the group terminated — last closing execution for fully-closed
 * groups, assignment date (never after expiration, unless part of the group
 * was bought back later) for assigned groups,
 * expiration date for expired groups, trade close date
 * as the fallback for groups swept in by a Closed/Expired trade. This keeps
 * each roll cycle atomic in the bars: a buyback debit never lands on a
 * different date than the credit it closes out. Groups with no resolvable
 * date contribute to realizedCashFlow but not to realizedByDate
 * (consumers attribute the residual to the trade close date).
 * STOCK and CASH legs are ignored here — consumers handle stock residuals.
 */
export function summarizeLegRealization(
    this: LegRealizationContext,
    trade: EnrichedTrade | null | undefined
): LegRealizationSummary {
    const result: LegRealizationSummary = {
        realizedCashFlow: 0,
        realizedByDate: new Map<string, number>(),
        hasOpenGroups: false,
        openCashFlow: 0,
        openByExpiryDate: new Map<string, number>(),
        openGroupKeys: new Set<string>(),
        orphanCloseGroups: 0,
        closeAfterExpiryLegs: 0
    }
    if (!trade) return result

    const rawLegs = Array.isArray(trade.legs) ? trade.legs : []
    if (!rawLegs.length) return result
    const summary = this.summarizeLegs(rawLegs)
    const legs = Array.isArray(summary?.legs) ? summary.legs : []

    interface ContractGroup {
        type: string
        expiration: string
        netOpen: number
        lastCloseDate: string
        lastExecDate: string
        legs: Record<string, unknown>[]
    }
    const groups = new Map<string, ContractGroup>()

    for (const normalized of legs) {
        const leg = normalized as unknown as Record<string, unknown>
        const type = ((leg.type as string) || '').toString().trim().toUpperCase()
        if (type !== 'CALL' && type !== 'PUT') continue
        const key = this.buildLegLifecycleKey(leg)
        let group = groups.get(key)
        if (!group) {
            group = {
                type,
                expiration: ((leg.expirationDate as string) || '').toString(),
                netOpen: 0,
                lastCloseDate: '',
                lastExecDate: '',
                legs: []
            }
            groups.set(key, group)
        }
        const quantity = Math.abs(Number(leg.quantity) || 0)
        const orderType = this.getNormalizedLegOrderType(leg)
        if (orderType === 'STO' || orderType === 'BTO') group.netOpen += quantity
        else if (orderType === 'BTC' || orderType === 'STC') group.netOpen -= quantity
        const executionDate = ((leg.executionDate as string) || '').toString()
        if ((orderType === 'BTC' || orderType === 'STC') && executionDate && group.expiration
            && executionDate.slice(0, 10) > group.expiration.slice(0, 10)) {
            result.closeAfterExpiryLegs += 1
        }
        if (executionDate > group.lastExecDate) group.lastExecDate = executionDate
        if ((orderType === 'BTC' || orderType === 'STC') && executionDate > group.lastCloseDate) {
            group.lastCloseDate = executionDate
        }
        group.legs.push(leg)
    }
    if (!groups.size) return result

    const tradeClosed = this.isClosedStatus(trade.status)
    const assignment = trade.lifecycleMeta?.hasAssignmentEvent
        ? matchAssignments(legs, leg => this.buildLegLifecycleKey(leg as unknown as Record<string, unknown>))
        : null
    const assignedPuts = assignment?.contracts ?? new Map<string, number>()

    const isExpired = (expiration: string): boolean => {
        if (!expiration) return false
        const expDate = this.parseDateValue(expiration)
        if (!expDate) return false
        const cutoff = new Date(expDate)
        cutoff.setUTCHours(21, 0, 0, 0)
        return cutoff < this.currentDate
    }

    let total = 0
    let openTotal = 0
    for (const [key, group] of groups) {
        const fullyClosed = group.netOpen <= 0
        if (group.netOpen < 0) result.orphanCloseGroups += 1
        const expired = isExpired(group.expiration)
        const assigned = group.netOpen > 0 && (assignedPuts.get(key) ?? 0) >= group.netOpen
        const terminated = tradeClosed || fullyClosed || expired || assigned
        if (!terminated) {
            result.hasOpenGroups = true
            result.openGroupKeys.add(key)
            let openGroupTotal = 0
            for (const leg of group.legs) {
                const cashFlow = this.calculateLegCashFlow(leg)
                if (Number.isFinite(cashFlow)) openGroupTotal += cashFlow
            }
            openTotal += openGroupTotal
            const expiryDate = (group.expiration || group.lastExecDate).slice(0, 10)
            if (expiryDate) {
                result.openByExpiryDate.set(expiryDate,
                    (result.openByExpiryDate.get(expiryDate) ?? 0) + openGroupTotal)
            }
            continue
        }

        let groupTotal = 0
        for (const leg of group.legs) {
            const cashFlow = this.calculateLegCashFlow(leg)
            if (Number.isFinite(cashFlow)) groupTotal += cashFlow
        }
        total += groupTotal

        // Termination date: prefer the group's own lifecycle event over the
        // trade-closed sweep, so a roll cycle stays on the date it ended.
        // An assigned put ends on its assignment date: the share booking, or
        // its expiration when the broker books the shares a few days later.
        let terminatedOn = ''
        if (fullyClosed) terminatedOn = (group.lastCloseDate || group.lastExecDate).slice(0, 10)
        else if (assigned) {
            const expiration = group.expiration.slice(0, 10)
            const assignedOn = assignment?.dates.get(key) ?? ''
            const assignedEnd = assignedOn && (!expiration || assignedOn < expiration) ? assignedOn : expiration
            // Contracts of the group bought back after the assignment end it later.
            const closedOn = group.lastCloseDate.slice(0, 10)
            terminatedOn = (closedOn > assignedEnd ? closedOn : assignedEnd) || group.lastExecDate.slice(0, 10)
        }
        else if (expired) terminatedOn = group.expiration.slice(0, 10)
        else terminatedOn = String(trade.closedDate ?? trade.openedDate ?? '').slice(0, 10) || group.lastExecDate.slice(0, 10)
        if (terminatedOn) {
            result.realizedByDate.set(terminatedOn,
                (result.realizedByDate.get(terminatedOn) ?? 0) + groupTotal)
        }
    }
    result.realizedCashFlow = parseFloat(total.toFixed(2))
    result.openCashFlow = parseFloat(openTotal.toFixed(2))
    return result
}
