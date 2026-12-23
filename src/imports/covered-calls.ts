// Joins calls sold on bought shares to those shares, as one Covered Call. A call stays a trade of
// its own when the shares do not cover it for as long as it is open: then it carries its own risk.

import type { ImportedTrade, ImportLeg } from '@types-gl'

type SideOf = (leg: ImportLeg) => string

/** Fractions of a share are written with up to six digits. */
const EPSILON = 1e-6
/** After every day an order can have. */
const LAST_DAY = '9999-12-31'

const contractOf = (leg: ImportLeg): string => `${leg.strike}|${leg.expirationDate}`
const sum = (legs: ImportLeg[]): number => legs.reduce((total, leg) => total + leg.quantity * leg.multiplier, 0)

const hasOnly = (trade: ImportedTrade, type: string): boolean => !trade.importReview && trade.legs.every((leg) => leg.type === type)

/** Shares bought up to a day, less those sold up to `soldUntil`. */
function sharesHeld(legs: ImportLeg[], day: string, sideOf: SideOf, soldUntil: (date: string) => boolean = (date) => date <= day): number {
    const shares = legs.filter((leg) => leg.type === 'STOCK');
    return sum(shares.filter((leg) => sideOf(leg) === 'OPEN' && leg.executionDate <= day))
        - sum(shares.filter((leg) => sideOf(leg) === 'CLOSE' && soldUntil(leg.executionDate)));
}

/** Shares that open sold calls may take, of the calls whose expiration is accepted. */
function sharesPromised(legs: ImportLeg[], day: string, sideOf: SideOf, expires: (date: string) => boolean): number {
    const calls = legs.filter((leg) => leg.type === 'CALL' && leg.executionDate <= day && expires(leg.expirationDate));
    return [...new Set(calls.map(contractOf))].reduce((total, contract) => {
        const same = calls.filter((leg) => contractOf(leg) === contract);
        // Buying back a call that is not in the file does not free any shares.
        return total + Math.max(0, sum(same.filter((leg) => sideOf(leg) === 'OPEN')) - sum(same.filter((leg) => sideOf(leg) === 'CLOSE')));
    }, 0);
}

/** Whether there are enough shares on every day; between orders nothing changes. */
function isCovered(legs: ImportLeg[], sideOf: SideOf): boolean {
    return legs.every(({ executionDate: day }) => {
        if (!day) return false;
        const open = sharesPromised(legs, day, sideOf, (expiration) => expiration > day);
        // On its last day a call may take the shares, so those sold that day still count for it.
        const ending = sharesPromised(legs, day, sideOf, (expiration) => expiration === day);
        return open <= sharesHeld(legs, day, sideOf) + EPSILON
            && ending <= sharesHeld(legs, day, sideOf, (sold) => sold < day) + EPSILON;
    });
}

/** The first purchase that covers the call, or as many as it takes, oldest first; null if there are too few shares. */
function findShares(call: ImportedTrade, holders: ImportedTrade[], soldOn: string, sideOf: SideOf): ImportedTrade[] | null {
    const covers = (trades: ImportedTrade[]) => isCovered([...trades, call].flatMap((trade) => trade.legs), sideOf);
    const single = holders.find((trade) => covers([trade]));
    if (single) return [single];

    const held = holders.filter((trade) => sharesHeld(trade.legs, soldOn, sideOf) > 0);
    const enough = held.findIndex((_, index) => covers(held.slice(0, index + 1)));
    return enough === -1 ? null : held.slice(0, enough + 1);
}

/** Returns the new trades with covered calls joined to their shares. */
export function joinCoveredCalls(newTrades: ImportedTrade[], sideOf: SideOf): ImportedTrade[] {
    const openedOn = (trade: ImportedTrade): string =>
        trade.legs.filter((leg) => sideOf(leg) === 'OPEN').map((leg) => leg.executionDate).sort()[0] ?? LAST_DAY;
    const byDate = (a: ImportedTrade, b: ImportedTrade) => openedOn(a).localeCompare(openedOn(b));

    const joined = new Set<ImportedTrade>();
    const holders = newTrades.filter((trade) => trade.ticker && trade.strategy === 'Stock Purchase' && hasOnly(trade, 'STOCK')).sort(byDate);
    const calls = newTrades.filter((trade) => trade.strategy === 'Short Call' && hasOnly(trade, 'CALL')).sort(byDate);

    calls.forEach((call) => {
        const candidates = holders.filter((trade) => trade.ticker === call.ticker && !joined.has(trade));
        const shares = findShares(call, candidates, openedOn(call), sideOf);
        if (!shares) return;

        const [target, ...others] = shares;
        const parts = [...others, call];
        target.legs.push(...parts.flatMap((trade) => trade.legs));
        target.strategy = 'Covered Call';
        target.status = [target, ...parts].find((trade) => trade.status !== 'Closed')?.status ?? 'Closed';
        parts.forEach((trade) => joined.add(trade));
    });
    return newTrades.filter((trade) => !joined.has(trade));
}
