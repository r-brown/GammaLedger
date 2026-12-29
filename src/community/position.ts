// How large a position is now, compared with its largest size since it was last flat.

import type { LegRealizationSummary } from '@calculations/leg-realization'
import type { NormalizedLeg } from '@types-gl/leg'
import { isOption, isShort, opens } from '@trades/leg-events'

const EPSILON = 1e-9

export interface PositionSize {
    /** Smaller than at its largest since the position was last flat. */
    isReduced: boolean
    /** The day the current position began, after the last day that ended with nothing held. */
    since: string
}

/** Contracts or shares of one type on one side: a roll replaces one contract of a slot by another. */
interface Slot { type: string; short: boolean; held: number; peak: number; lastExpiration: string }
interface Change { slot: string; contract: string; opened: number; ended: number }

const dayOf = (date: string | null | undefined): string => (date ?? '').slice(0, 10)
const sizeOf = (leg: NormalizedLeg): number => Math.abs(leg.quantity) * (leg.type === 'STOCK' ? leg.multiplier : 1)
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)

/** Every opening fill, and every way a contract or share ended, by day. */
function changesByDay(legs: NormalizedLeg[], { endedLots }: LegRealizationSummary, keyOf: (leg: NormalizedLeg) => string): Map<string, Change[]> {
    const days = new Map<string, Change[]>()
    const add = (date: string, change: Change) => { days.set(date, [...days.get(date) ?? [], change]) }
    const contractKey = (leg: NormalizedLeg) => leg.type === 'STOCK' ? leg.type : keyOf(leg)
    const slotOf = (leg: NormalizedLeg) => `${leg.type}|${isShort(leg)}`
    const openings = legs.filter(leg => opens(leg) && leg.type !== 'CASH')
    for (const leg of openings) add(dayOf(leg.executionDate), { slot: slotOf(leg), contract: contractKey(leg), opened: sizeOf(leg), ended: 0 })
    for (const { key, date, quantity, kind } of endedLots) {
        const opening = openings.find(leg => contractKey(leg) === key)
        // A close without an opening never belonged to the position.
        if (opening && kind !== 'orphan') add(date, { slot: slotOf(opening), contract: key, opened: 0, ended: quantity })
    }
    return days
}

/**
 * The largest size a slot had on one day. The order within a day is unknown: what was closed can only
 * have come on top of the size at the end of the day if it was opened that day and not replaced.
 */
function largestOf(changes: Change[], before: number, after: number): number {
    const ended = sum(changes.map(change => change.ended))
    const endedContracts = new Set(changes.filter(change => change.ended > 0).map(change => change.contract))
    const replaced = sum(changes.filter(change => !endedContracts.has(change.contract)).map(change => change.opened))
    return Math.max(before, after + Math.max(0, ended - before - replaced))
}

export function measurePosition(legs: NormalizedLeg[], realization: LegRealizationSummary, keyOf: (leg: NormalizedLeg) => string): PositionSize {
    const slots = new Map<string, Slot>()
    let since = ''
    for (const [date, changes] of [...changesByDay(legs, realization, keyOf)].sort(([a], [b]) => a.localeCompare(b))) {
        if (![...slots.values()].some(slot => slot.held > EPSILON)) {
            slots.clear()
            since = date
        }
        for (const name of new Set(changes.map(change => change.slot))) {
            const [type, short] = name.split('|')
            const slot = slots.get(name) ?? { type, short: short === 'true', held: 0, peak: 0, lastExpiration: '' }
            const own = changes.filter(change => change.slot === name)
            const after = slot.held + sum(own.map(change => change.opened - change.ended))
            slot.peak = Math.max(slot.peak, largestOf(own, slot.held, after))
            slot.held = after
            slots.set(name, slot)
        }
    }
    for (const leg of legs.filter(one => opens(one) && isOption(one) && dayOf(one.executionDate) >= since)) {
        const slot = slots.get(`${leg.type}|${isShort(leg)}`)
        if (slot && leg.expirationDate > slot.lastExpiration) slot.lastExpiration = leg.expirationDate
    }
    return { isReduced: [...slots.values()].some(slot => slot.held < slot.peak - EPSILON && !comesAndGoes(slot, realization)), since }
}

/** Options on held shares, and short options against a longer one, are sold again and again while the position stays. */
function comesAndGoes({ type, short, lastExpiration }: Slot, { openLots }: LegRealizationSummary): boolean {
    if (type === 'STOCK') return false
    return openLots.some(lot => lot.type === 'STOCK'
        || (short && lot.type === type && lot.side === 'long' && lot.expiration > lastExpiration))
}
