import * as fc from 'fast-check'
import type { NormalizedLeg } from '@types-gl/leg'
import { describe, expect, test } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const LEAPS = '2028-01-21'
const pmcc = () => trade("Poor Man's Covered Call", [leg('BTO', 'CALL', 80, 25, 1, LEAPS), leg('STO', 'CALL', 110, 2)], { id: 'PMCC', ticker: 'AAA' })
const halfSold = () => trade('Wheel', [
    shares('BTO', 100, 200), shares('STC', 110, 100, '2026-12-10')
], { id: 'HALF', ticker: 'AAA' })
/** Put 100 sold for 200 and assigned; no call sold yet. */
const uncovered = () => trade('Wheel', [
    leg('STO', 'PUT', 100, 2, 1, '2026-12-18'), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })
], { id: 'WHEEL', ticker: 'AAA' })

describe('shares still held', () => {
    test('the gain on sold shares is realized, not left in the remaining ones', () => {
        const context = createContext({ quotes: { AAA: 100 } })
        const stats = context.stats([halfSold()])
        expect(stats.realizedPL).toBe(1000)
        expect(stats.unrealizedPL).toBe(0)
        expect(context.trades[0]).toMatchObject({ shares: 100, effectiveCostBasis: 10000, marketValue: 10000, unrealizedPL: 0, pl: 1000 })
    })

    test('premium of an uncovered wheel counts once', () => {
        // 200 premium realized, shares bought at 100 now at 103.
        const stats = createContext({ quotes: { AAA: 103 } }).stats([uncovered()])
        expect(stats.realizedPL).toBe(200)
        expect(stats.unrealizedPL).toBe(300)
        expect(stats.tickerPL[0]).toMatchObject({ realizedPL: 200, unrealizedPL: 300 })
    })

    test('without a quote they are carried at cost and counted as unpriced', () => {
        const stats = createContext().stats([uncovered()])
        expect(stats.realizedPL).toBe(200)
        expect(stats.unrealizedPL).toBe(0)
        expect(stats.unrealizedQuoteCoverage).toEqual({ marked: 0, total: 1, unmarkedTickers: ['AAA'] })
    })

    test('the wheel table shows the shares left, not all shares ever bought', () => {
        const [entry] = createContext({ quotes: { AAA: 100 } }).stats([halfSold()]).assignmentStats.assignments
        expect(entry).toMatchObject({ shares: 100, assignmentCostBasis: 10000, effectiveCostBasis: 10000, costBasisPerShare: 100, uncoveredShares: 100 })
    })

    test('a manual status decides whether shares are held', () => {
        const context = createContext({ quotes: { AAA: 103 } })
        const enriched = context.enrichTradeData({ ...uncovered(), status: 'Closed' })
        expect(enriched).toMatchObject({ status: 'Assigned', marketValue: 10300 })
    })
})

describe('assigned wheel with a share price and no open contract', () => {
    // Sold last, so nothing but the assignment says that the put is over.
    const early = () => trade('Wheel', [
        leg('STO', 'PUT', 100, 2), shares('BTO', 100, 100, '2026-12-18', { isAssignment: true })
    ], { id: 'EARLY', ticker: 'AAA' })

    test('is marked to market', () => {
        expect(createContext({ quotes: { AAA: 103 } }).stats([early()]).unrealizedQuoteCoverage).toMatchObject({ marked: 1, total: 1 })
    })

    test('is in the list of assigned trades', () => {
        const context = createContext({ quotes: { AAA: 103 } })
        expect(context.stats([early()]).assignedTradesList).toEqual([context.trades[0]])
    })
})

describe("Poor Man's Covered Call", () => {
    test('valued at its option quotes', () => {
        // Long call worth 2700, short call 150: 2550 - (2500 - 200).
        const stats = createContext({ quotes: { AAA: 105 }, optionValues: { PMCC: 2550 } }).stats([pmcc()])
        expect(stats.unrealizedPL).toBe(250)
        expect(stats.unrealizedQuoteCoverage).toMatchObject({ marked: 1, total: 1 })
    })

    test('with only a share price the long call is carried at cost', () => {
        const context = createContext({ quotes: { AAA: 105 } })
        const stats = context.stats([pmcc()])
        expect(stats.unrealizedPL).toBe(200)
        expect(stats.unrealizedQuoteCoverage).toMatchObject({ marked: 0, total: 1 })
        expect(context.trades[0]).toMatchObject({ longCallCarryingValue: 2500, effectiveCostBasis: 2300, marketValue: null, unrealizedPL: 200 })
    })

    test('half of the long calls sold', () => {
        // Two calls at 25, one sold at 30: 500 realized; one left at cost 2500, worth 2800.
        const legs = [leg('BTO', 'CALL', 80, 25, 2, LEAPS), leg('STC', 'CALL', 80, 30, 1, LEAPS, '2026-12-10')]
        const stats = createContext({ optionValues: { P2: 2800 } }).stats([trade('PMCC', legs, { id: 'P2' })])
        expect(stats.realizedPL).toBe(500)
        expect(stats.unrealizedPL).toBe(300)
    })
})

test('an assigned put whose shares are kept in another trade is finished', () => {
    const stats = createContext().stats([trade('Cash-Secured Put', [leg('STO', 'PUT', 100, 3)], { status: 'Assigned', exitReason: 'Assigned', closedDate: '2026-12-15' })])
    expect(stats.realizedPL).toBe(300)
    expect(stats.pendingPremium).toBe(0)
})

/** Builds a random trade and keeps its own books: all cash paid or received, and what is left. */
interface Books { legs: NormalizedLeg[]; cash: number; held: number; openOptions: boolean }
const cents = (value: number) => Math.round(value * 100) / 100
const step = fc.record({
    price: fc.integer({ min: 5, max: 900 }), exit: fc.integer({ min: 0, max: 900 }), fee: fc.integer({ min: 0, max: 200 }),
    quantity: fc.integer({ min: 1, max: 4 }), part: fc.integer({ min: 1, max: 4 }), ending: fc.constantFrom('expire', 'close', 'assign', 'open')
})
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

function recorder(): Books & { add: (item: NormalizedLeg) => void } {
    const books: Books = { legs: [], cash: 0, held: 0, openOptions: false }
    return Object.assign(books, {
        add(item: NormalizedLeg) {
            books.legs.push(item)
            books.cash += (item.orderType!.startsWith('S') ? 1 : -1) * item.premium * item.quantity * item.multiplier - item.fees
        }
    })
}

function randomWheel(steps: Step[]): Books {
    const books = recorder()
    steps.forEach(({ price, exit, fee, quantity, part, ending }, index) => {
        const month = String(index + 3).padStart(2, '0')
        const [sold, bought, ends] = [`2026-${month}-02`, `2026-${month}-10`, `2026-${month}-20`]
        const covered = books.held > 0
        const type = covered ? 'CALL' : 'PUT'
        const count = covered ? Math.min(quantity, books.held / 100) : quantity
        const some = Math.min(part, count)
        const strike = 90 + index
        const last = ending === 'open' && index === steps.length - 1
        const expiration = last ? '2027-02-19' : ends
        books.add(leg('STO', type, strike, price / 100, count, expiration, sold, { fees: fee / 100 }))
        if (ending === 'close') books.add(leg('BTC', type, strike, exit / 100, some, expiration, bought, { fees: fee / 100 }))
        if (ending === 'assign') {
            books.add(shares(covered ? 'STC' : 'BTO', strike, some * 100, ends, { isAssignment: true }))
            books.held += (covered ? -1 : 1) * some * 100
        }
        if (last) {
            books.openOptions = true
            if (covered) {
                // Part of the shares sold at market below the strike while the call runs.
                books.add(shares('STC', strike - 3.5, 50, bought))
                books.held -= 50
            }
        }
    })
    return books
}

function randomDiagonal(steps: Step[], longType: 'CALL' | 'PUT', longExpiration: string): Books {
    const books = recorder()
    const { quantity, price, part, exit, fee } = steps[0]
    books.add(leg('BTO', longType, 80, price / 20, quantity, longExpiration, '2026-02-02', { fees: fee / 100 }))
    steps.slice(1).forEach((entry, index) => {
        const month = String(index + 3).padStart(2, '0')
        const last = entry.ending === 'open' && index === steps.length - 2
        const expiration = last ? '2027-02-19' : `2026-${month}-20`
        books.add(leg('STO', longType, 100 + index, entry.price / 100, quantity, expiration, `2026-${month}-02`, { fees: entry.fee / 100 }))
        if (entry.ending === 'close') books.add(leg('BTC', longType, 100 + index, entry.exit / 100, Math.min(entry.part, quantity), expiration, `2026-${month}-09`))
        if (last) books.openOptions = true
    })
    const closed = Math.min(part, quantity)
    books.add(leg('STC', longType, 80, exit / 20, closed, longExpiration, '2026-12-14'))
    if (closed < quantity) books.openOptions = true
    return books
}

test('realized + unrealized = all cash + market value of what is left', async () => {
    const trades = fc.record({
        steps: fc.array(step, { minLength: 2, maxLength: 8 }), kind: fc.constantFrom('Wheel', "Poor Man's Covered Call", 'Bull Put Spread'),
        quote: fc.integer({ min: 100, max: 30000 }), optionValue: fc.integer({ min: -90000, max: 90000 })
    })
    await fc.assert(fc.property(fc.array(trades, { minLength: 1, maxLength: 4 }), entries => {
        const quotes: Record<string, number> = {}
        const optionValues: Record<string, number> = {}
        let expected = 0
        const list = entries.map(({ steps, kind, quote, optionValue }, index) => {
            const books = kind === 'Wheel' ? randomWheel(steps)
                : kind === 'Bull Put Spread' ? randomDiagonal(steps, 'PUT', '2027-02-19') : randomDiagonal(steps, 'CALL', LEAPS)
            const id = `R${index}`
            quotes[id] = quote / 100
            if (books.openOptions) optionValues[id] = optionValue / 100
            expected += books.cash + books.held * quotes[id] + (optionValues[id] ?? 0)
            return trade(kind, books.legs, { id, ticker: id })
        })
        const stats = createContext({ quotes, optionValues }).stats(list)
        expect(Math.abs(cents(stats.realizedPL + stats.unrealizedPL) - cents(expected))).toBeLessThanOrEqual(0.05)
        const rows = stats.tickerPL.reduce((sum: number, row: { totalPL: number }) => sum + row.totalPL, 0)
        expect(Math.abs(rows - stats.realizedPL - stats.unrealizedPL)).toBeLessThanOrEqual(0.05)
    }), { numRuns: 400, seed: 7 })
})
