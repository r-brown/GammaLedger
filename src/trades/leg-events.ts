// What the legs of one day did to a position: opened, closed, rolled or assigned it.

/** The parts of a leg the rules look at. Numbers from a trade and texts from the form both work. */
export interface EventLeg {
    type?: string
    orderType?: string | null
    strike?: number | string | null
    expirationDate?: string
}

export type LegEvent = 'opened' | 'closed' | 'rolled' | 'opened and closed' | 'assigned'

export const isOption = (leg: EventLeg): boolean => leg.type === 'CALL' || leg.type === 'PUT'
export const opens = (leg: EventLeg): boolean => leg.orderType?.endsWith('O') ?? false
export const sells = (leg: EventLeg): boolean => leg.orderType?.startsWith('S') ?? false
/** The side of the position a leg belongs to: selling to open and buying to close are both short. */
export const isShort = (leg: EventLeg): boolean => sells(leg) === opens(leg)
export const contractOf = (leg: EventLeg): string =>
    isOption(leg) ? [leg.type, Number(leg.strike), leg.expirationDate].join('|') : leg.type ?? ''

/** A roll closes a contract and opens another of the same type on the same side. */
export function legEvent(legs: EventLeg[], assigned: boolean): LegEvent {
    if (assigned) return 'assigned'
    const opened = legs.filter(opens), closed = legs.filter(leg => !opens(leg))
    if (!closed.length) return 'opened'
    if (!opened.length) return 'closed'
    const isRoll = closed.some(from => opened.some(to => isOption(from) && from.type === to.type
        && isShort(from) === isShort(to) && contractOf(from) !== contractOf(to)))
    return isRoll ? 'rolled' : 'opened and closed'
}
