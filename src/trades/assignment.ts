// src/trades/assignment.ts — which short puts were closed by buying the shares, and which
// short calls by selling them.
//
// Put assignment (OCC): the writer buys 100 shares per contract at the strike.
// The premium is separate and is not part of the share price. The short put
// ends on the assignment date, which is never later than its expiration.

import type { NormalizedLeg } from '@types-gl/leg'

// Slack between an expiration or $0 buyback and the share booking: weekend plus holiday.
const BOOKING_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;

function dayTime(value: string | null | undefined): number {
    return Date.parse((value || '').slice(0, 10));
}

/** Whether a purchase or sale of shares can belong to contracts that ended on another day. */
export const isBookedAround = (ended: string, booked: string): boolean =>
    Math.abs(dayTime(ended) - dayTime(booked)) <= BOOKING_WINDOW_MS;

/**
 * The order in which $0 closing legs can be assignments: flagged ones, then those closed before their
 * expiration, as a contract with time left is not worthless, then the ones deepest in the money.
 */
function byAssignment(a: NormalizedLeg, b: NormalizedLeg): number {
    const isEarly = (leg: NormalizedLeg) => dayTime(leg.executionDate) < dayTime(leg.expirationDate);
    const depth = (leg: NormalizedLeg) => leg.type === 'PUT' ? Number(leg.strike) : -Number(leg.strike);
    return Number(b.isAssignment === true) - Number(a.isAssignment === true)
        || Number(isEarly(b)) - Number(isEarly(a))
        || depth(b) - depth(a);
}

/**
 * The $0 buybacks that belong to a purchase on `date`: flagged ones, then those not later than the
 * purchase, as the put ends before its shares are booked, then the nearest day.
 */
function byDay(a: NormalizedLeg, b: NormalizedLeg, date: number): number {
    const isLater = (leg: NormalizedLeg) => dayTime(leg.executionDate) > date;
    const distance = (leg: NormalizedLeg) => Math.abs(dayTime(leg.executionDate) - date) || 0;
    return Number(b.isAssignment === true) - Number(a.isAssignment === true)
        || Number(isLater(a)) - Number(isLater(b))
        || distance(a) - distance(b);
}

/** One share purchase (partial fills added up) and the puts that explain it. */
export interface AssignmentPurchase {
    legs: NormalizedLeg[]
    shares: number
    /** Shares accounted for by assigned puts and $0 put buybacks. */
    explainedShares: number
    /** Σ strike × shares over the explained shares. */
    explainedStrikeShares: number
    /**
     * The legs show the assignment itself: the purchase is flagged as one, or
     * every explaining put expired around that date or has a $0 buyback.
     * False for an early assignment inferred from an open put alone, and for
     * a buyback that an earlier purchase left over: it can have expired worthless.
     */
    confirmed: boolean
}

export interface AssignmentMatch {
    /** Short PUT contracts closed by share purchases, per lifecycle key. */
    contracts: Map<string, number>
    /** 'YYYY-MM-DD' of the latest purchase that assigned contracts of each key. */
    dates: Map<string, string>
    purchases: AssignmentPurchase[]
    /** The $0 put buybacks that explain bought shares, and so record an assignment. */
    buybacks: ReadonlySet<NormalizedLeg>
}

function isUnpricedShareBuy(leg: NormalizedLeg): boolean {
    return leg.type === 'STOCK' && leg.orderType === 'BTO' && sharePrice(leg) === 0;
}

/**
 * Entered price per share of a purchase: the strike field, else the premium
 * (the leg form stores it there). An inferred price does not count: it is
 * matched and priced again from the puts.
 */
function sharePrice(leg: NormalizedLeg): number {
    if (leg.priceInferred) return 0;
    return Number(leg.strike) > 0 ? Number(leg.strike) : Math.max(0, Number(leg.premium) || 0);
}

/** Short contracts of one lifecycle key that a purchase could have closed. */
interface Candidate {
    key: string
    legs: NormalizedLeg[]
    strike: number
    multiplier: number
    count: number
}

/**
 * Open short contracts that a share booking on `date` could have closed, nearest
 * expiration first, then expired ones (latest first). A contract sold on that
 * date counts only if it expires that day: assignment is booked after the sale.
 */
function openShortContracts(
    options: NormalizedLeg[],
    keyOf: (leg: NormalizedLeg) => string,
    date: number,
    taken: Map<string, number>
): Candidate[] {
    const byKey = new Map<string, NormalizedLeg[]>();
    for (const leg of options) {
        const key = keyOf(leg);
        byKey.set(key, [...(byKey.get(key) ?? []), leg]);
    }
    const rank = (group: NormalizedLeg[]) => {
        const gap = dayTime(group[0].expirationDate) - date;
        return gap < -BOOKING_WINDOW_MS ? [1, -gap] : [0, gap || 0];
    };
    return [...byKey]
        .sort(([, a], [, b]) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1])
        .map(([key, group]) => {
            let openThen = 0;
            let openNow = 0;
            // Net contracts added on the purchase date that cannot be assigned yet.
            let soldThatDay = 0;
            for (const leg of group) {
                if (leg.orderType !== 'STO' && leg.orderType !== 'BTC') continue;
                const change = (leg.orderType === 'STO' ? 1 : -1) * Math.abs(leg.quantity);
                openNow += change;
                const executed = dayTime(leg.executionDate);
                if (!(executed > date)) openThen += change;
                if (executed === date && dayTime(leg.expirationDate) !== date) soldThatDay += change;
            }
            openThen -= Math.max(0, soldThatDay);
            const used = taken.get(key) ?? 0;
            return {
                key,
                legs: group,
                strike: Number(group[0].strike),
                multiplier: group[0].multiplier,
                count: Math.max(0, Math.min(openThen - used, openNow - used))
            };
        })
        .filter(candidate => candidate.count > 0);
}

/**
 * Matches share purchases to the short puts they closed, only where the legs
 * establish it. Each share counts once, and only against puts open on the
 * purchase date (see openShortContracts).
 *
 * A purchase with a price matches puts at that strike; shares bought at any
 * other price are a market purchase. The one exception is a price equal to the
 * contract-weighted strike of several assigned strikes that together make up
 * exactly the purchase (what priceAssignmentShares writes).
 *
 * A purchase without a price matches $0 put buybacks booked next to it, then
 * the open puts not expired before it, but only if they share one strike or
 * the purchase takes all of them. Otherwise which put was assigned is unknown
 * and none is matched. The same holds when open puts and a buyback that an
 * earlier purchase left over could both explain it. A leg without a date is not ruled out by the date tests.
 */
export function matchAssignments(
    legs: NormalizedLeg[],
    keyOf: (leg: NormalizedLeg) => string
): AssignmentMatch {
    // Partial fills of one purchase are added up before counting whole contracts.
    const grouped = new Map<string, { price: number; date: number; day: string; purchase: AssignmentPurchase }>();
    for (const leg of legs) {
        if (leg.type !== 'STOCK' || leg.orderType !== 'BTO') continue;
        const price = sharePrice(leg);
        const id = `${price}|${leg.executionDate}`;
        let entry = grouped.get(id);
        if (!entry) {
            entry = {
                price,
                date: dayTime(leg.executionDate),
                day: (leg.executionDate || '').slice(0, 10),
                purchase: { legs: [], shares: 0, explainedShares: 0, explainedStrikeShares: 0, confirmed: true }
            };
            grouped.set(id, entry);
        }
        entry.purchase.legs.push(leg);
        entry.purchase.shares += Math.abs(leg.quantity) * leg.multiplier;
    }

    const puts = legs.filter(leg => leg.type === 'PUT');
    /** Shares each $0 buyback can still explain: those of its other contracts may be booked on another day. */
    const buybackShares = new Map(puts.filter(leg => leg.orderType === 'BTC' && !Number(leg.premium))
        .map(leg => [leg, Math.abs(leg.quantity) * leg.multiplier]));
    const sharesLeftOf = (leg: NormalizedLeg) => buybackShares.get(leg) ?? 0;
    const assignedBuybacks = new Set<NormalizedLeg>();
    const contracts = new Map<string, number>();
    const dates = new Map<string, string>();

    // By date; on one date the priced purchases claim their puts first.
    const ordered = [...grouped.values()].sort((a, b) => a.date - b.date || b.price - a.price);
    for (const { price, date, day, purchase } of ordered) {
        let sharesLeft = purchase.shares;
        const explain = (shares: number, putStrike: number) => {
            const counted = Math.max(0, Math.min(shares, purchase.shares - purchase.explainedShares));
            purchase.explainedShares += counted;
            purchase.explainedStrikeShares += counted * putStrike;
        };
        const nearbyBuybacks = (pool: NormalizedLeg[]) => pool.filter(leg =>
            sharesLeftOf(leg) > 0
            && !(Math.abs(dayTime(leg.executionDate) - date) > BOOKING_WINDOW_MS));
        // A $0 buyback booked next to the purchase already closed its puts.
        const useBuybacks = (buybacks: NormalizedLeg[]) => {
            for (const leg of [...buybacks].sort((a, b) => byDay(a, b, date) || byAssignment(a, b))) {
                const shares = Math.min(sharesLeftOf(leg), sharesLeft);
                if (shares <= 0) continue;
                sharesLeft -= shares;
                buybackShares.set(leg, sharesLeftOf(leg) - shares);
                explain(shares, Number(leg.strike));
                assignedBuybacks.add(leg);
            }
        };
        // An earlier purchase did not need it, so the put can have expired worthless.
        const isLeftOver = (leg: NormalizedLeg) => !leg.isAssignment
            && ordered.some(earlier => earlier.date < date && earlier.date >= dayTime(leg.executionDate));
        const flagged = purchase.legs.some(leg => leg.isAssignment);
        const assign = (candidates: Candidate[]) => {
            for (const candidate of candidates) {
                const count = Math.min(candidate.count, Math.floor(sharesLeft / candidate.multiplier));
                if (count <= 0) continue;
                contracts.set(candidate.key, (contracts.get(candidate.key) ?? 0) + count);
                if (day && (dates.get(candidate.key) ?? '') < day) dates.set(candidate.key, day);
                sharesLeft -= count * candidate.multiplier;
                const expiresThen = Math.abs(dayTime(candidate.legs[0].expirationDate) - date) <= BOOKING_WINDOW_MS;
                if (!flagged && !expiresThen) purchase.confirmed = false;
                explain(count * candidate.multiplier, candidate.strike);
            }
        };
        const sharesOf = (candidates: Candidate[]) =>
            candidates.reduce((sum, candidate) => sum + candidate.count * candidate.multiplier, 0);

        if (price > 0) {
            const atPrice = puts.filter(leg => Math.abs(Number(leg.strike) - price) <= 0.01);
            useBuybacks(nearbyBuybacks(atPrice));
            assign(openShortContracts(atPrice, keyOf, date, contracts));
            if (purchase.explainedShares > 0) continue;

            const nearby = nearbyBuybacks(puts);
            const open = openShortContracts(puts, keyOf, date, contracts);
            const isAverage = (buybacks: NormalizedLeg[]) => {
                const parts = [
                    ...buybacks.map(leg => ({ strike: Number(leg.strike), shares: sharesLeftOf(leg) })),
                    ...open.map(candidate => ({ strike: candidate.strike, shares: candidate.count * candidate.multiplier }))
                ];
                const total = parts.reduce((sum, part) => sum + part.shares, 0);
                const weighted = parts.reduce((sum, part) => sum + part.strike * part.shares, 0) / total;
                return total === purchase.shares && Math.abs(weighted - price) <= 0.0001;
            };
            const buybacks = [nearby, nearby.filter(leg => !isLeftOver(leg))].find(isAverage);
            if (buybacks) {
                useBuybacks(buybacks);
                assign(open);
            }
            continue;
        }

        const nearby = nearbyBuybacks(puts);
        // The put ends before its shares are booked, so one closed later is the last choice.
        const isLater = (leg: NormalizedLeg) => !leg.isAssignment && dayTime(leg.executionDate) > date;
        useBuybacks(nearby.filter(leg => !isLeftOver(leg) && !isLater(leg)));
        const live = openShortContracts(puts, keyOf, date, contracts)
            .filter(candidate => !(dayTime(candidate.legs[0].expirationDate) - date < -BOOKING_WINDOW_MS));
        const leftOver = nearby.filter(isLeftOver);
        if (leftOver.length && sharesLeft > 0) {
            if (live.length) continue;
            purchase.confirmed = false;
            useBuybacks(leftOver);
        }
        useBuybacks(nearby.filter(isLater));
        if (new Set(live.map(candidate => candidate.strike)).size === 1 || sharesOf(live) <= sharesLeft) {
            assign(live);
        }
    }
    return { contracts, dates, purchases: ordered.map(entry => entry.purchase), buybacks: assignedBuybacks };
}

/**
 * Short PUT contracts closed by share purchases, per lifecycle key, on top of
 * the closing legs already recorded. See matchAssignments.
 */
export function matchAssignedPuts(
    legs: NormalizedLeg[],
    keyOf: (leg: NormalizedLeg) => string
): Map<string, number> {
    return matchAssignments(legs, keyOf).contracts;
}

/**
 * Short calls closed by selling the shares, the mirror of matchAssignments: the writer sells
 * 100 shares per contract at the strike. A sale at the strike of an open short call, or one
 * flagged as an assignment, closes as many of those calls as the shares cover; a sale at any
 * other price is a market sale and leaves the calls open. A call that expired longer before the
 * sale than a late booking explains was not assigned. The date is never after the expiration.
 * A flagged sale ends calls at its price first, then the nearest expiration, then the lowest strike.
 * `deliveries` holds the sales that ended calls, and the $0 closing legs that record it.
 */
export function matchCalledAwayCalls(
    legs: NormalizedLeg[],
    keyOf: (leg: NormalizedLeg) => string
): { contracts: Map<string, number>; dates: Map<string, string>; deliveries: ReadonlySet<NormalizedLeg> } {
    const sales = new Map<string, { legs: NormalizedLeg[]; price: number; date: number; day: string; shares: number; flagged: boolean }>();
    for (const leg of legs) {
        if (leg.type !== 'STOCK' || leg.orderType !== 'STC') continue;
        const price = sharePrice(leg);
        const id = `${price}|${leg.executionDate}|${leg.isAssignment === true}`;
        const sale = sales.get(id) ?? {
            legs: [], price, date: dayTime(leg.executionDate), day: (leg.executionDate || '').slice(0, 10),
            shares: 0, flagged: leg.isAssignment === true
        };
        sale.legs.push(leg);
        sale.shares += Math.abs(leg.quantity) * leg.multiplier;
        sales.set(id, sale);
    }

    const calls = legs.filter(leg => leg.type === 'CALL');
    // Assigned calls that have a $0 closing leg of their own; the shares sold for them end no other call.
    const booked = calls
        .filter(leg => leg.orderType === 'BTC' && !Number(leg.premium))
        .map(leg => ({ leg, shares: Math.abs(leg.quantity) * leg.multiplier }));
    const contracts = new Map<string, number>();
    const dates = new Map<string, string>();
    const deliveries = new Set<NormalizedLeg>();
    for (const { legs: sold, price, date, day, shares, flagged } of [...sales.values()].sort((a, b) => a.date - b.date)) {
        let sharesLeft = shares;
        const isAtPrice = (strike: unknown) => Math.abs(Number(strike) - price) <= 0.01;
        const inOrder = [...booked].sort((a, b) =>
            Number(isAtPrice(b.leg.strike)) - Number(isAtPrice(a.leg.strike)) || byAssignment(a.leg, b.leg));
        for (const entry of inOrder) {
            if (!flagged && Math.abs(Number(entry.leg.strike) - price) > 0.01) continue;
            if (Math.abs(dayTime(entry.leg.executionDate) - date) > BOOKING_WINDOW_MS) continue;
            const explained = Math.min(entry.shares, sharesLeft);
            entry.shares -= explained;
            sharesLeft -= explained;
            if (explained > 0) for (const delivered of [entry.leg, ...sold]) deliveries.add(delivered);
        }
        const candidates = openShortContracts(calls, keyOf, date, contracts).filter(candidate =>
            (flagged || Math.abs(candidate.strike - price) <= 0.01)
            && !(dayTime(candidate.legs[0].expirationDate) - date < -BOOKING_WINDOW_MS))
            // The nearest expiration first: exercising a longer option early gives its time value away.
            .sort((a, b) => Number(isAtPrice(b.strike)) - Number(isAtPrice(a.strike))
                || dayTime(a.legs[0].expirationDate) - dayTime(b.legs[0].expirationDate) || a.strike - b.strike);
        for (const candidate of candidates) {
            const count = Math.min(candidate.count, Math.floor(sharesLeft / candidate.multiplier));
            if (count <= 0) continue;
            sharesLeft -= count * candidate.multiplier;
            for (const leg of sold) deliveries.add(leg);
            contracts.set(candidate.key, (contracts.get(candidate.key) ?? 0) + count);
            const expiration = (candidate.legs[0].expirationDate || '').slice(0, 10);
            const ended = expiration && (!day || expiration < day) ? expiration : day;
            if (ended > (dates.get(candidate.key) ?? '')) dates.set(candidate.key, ended);
        }
    }
    return { contracts, dates, deliveries };
}

/**
 * Prices share purchases recorded without a price (no strike, no premium):
 * when matchAssignments establishes assigned puts for every share, the price is
 * their contract-weighted strike, written to both `strike` and `premium` and
 * marked `priceInferred`, so it is recomputed on every load and never saved
 * (buildLegStorageSnapshot). `priceAssumed` marks a price that rests on an
 * open put alone. Shares nothing explains stay at $0 and are counted in
 * `unpriced`, never guessed. Unchanged legs are returned as the same objects;
 * the input is not mutated.
 */
export function priceAssignmentShares(
    legs: NormalizedLeg[],
    keyOf: (leg: NormalizedLeg) => string
): { legs: NormalizedLeg[]; priced: number; assumed: number; unpriced: number } {
    const unpricedLegs = legs.filter(isUnpricedShareBuy);
    if (!unpricedLegs.length) return { legs, priced: 0, assumed: 0, unpriced: 0 };

    const prices = new Map<NormalizedLeg, { price: number; assumed: boolean }>();
    for (const purchase of matchAssignments(legs, keyOf).purchases) {
        if (!(purchase.shares > 0) || purchase.explainedShares < purchase.shares) continue;
        const price = Number((purchase.explainedStrikeShares / purchase.shares).toFixed(4));
        if (!(price > 0)) continue;
        for (const leg of purchase.legs) {
            if (isUnpricedShareBuy(leg)) prices.set(leg, { price, assumed: !purchase.confirmed });
        }
    }

    return {
        legs: legs.map(leg => {
            if (!isUnpricedShareBuy(leg)) return leg;
            const found = prices.get(leg);
            if (found) {
                return { ...leg, strike: found.price, premium: found.price, priceInferred: true, priceAssumed: found.assumed };
            }
            // A price inferred earlier that no longer holds goes back to unpriced.
            return leg.priceInferred ? { ...leg, strike: null, premium: 0, priceInferred: false, priceAssumed: false } : leg;
        }),
        priced: prices.size,
        assumed: [...prices.values()].filter(found => found.assumed).length,
        unpriced: unpricedLegs.length - prices.size
    };
}
