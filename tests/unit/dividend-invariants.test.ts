// Random books with and without dividends. A dividend may move only the figures it belongs to, by
// exactly its amount. The generator is seeded, so a failure repeats.
import { expect, it } from 'vitest'
import { scopeRealizedToRange } from '../../src/ui/tables/ticker-pl-range'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const BOOKS = 150
const LATER = '2027-02-19'

let state = 7
function random(): number {
    state = (state + 0x6D2B79F5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
}
const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1))
const cents = (from: number, to: number) => int(from * 100, to * 100) / 100
const pick = <T>(items: T[]): T => items[int(0, items.length - 1)]
const fees = () => ({ fees: cents(0, 2) })
const price = () => cents(20, 90)
const premium = () => cents(1, 4)
const assigned = { isAssignment: true }

const bought = (quantity: number, date = '2026-09-02') => shares('BTO', price(), quantity, date, fees())
const sold = (quantity: number) => shares('STC', price(), quantity, '2026-11-09', fees())
const shortShares = (quantity: number) => leg('STO', 'STOCK', null, price(), quantity, '', '2026-09-02', fees())
const oldCall = () => leg('STO', 'CALL', 60, premium(), 1, '2026-11-20', '2026-10-20', fees())
const openCall = () => leg('STO', 'CALL', 60, premium(), 1, LATER, '2026-12-01', fees())
const assignedPut = () => [leg('STO', 'PUT', 50, premium(), 1, '2026-10-16', '2026-09-02', fees()), shares('BTO', 50, 100, '2026-10-16', assigned)]

const POSITIONS: Record<string, () => Record<string, unknown>> = {
    'shares held': () => trade('Long Stock', [bought(int(1, 300))]),
    'shares partly sold': () => trade('Long Stock', [bought(200), sold(int(1, 199))]),
    'shares sold': () => trade('Long Stock', [bought(150), sold(150)]),
    'short shares': () => trade('Short Stock', [shortShares(int(1, 300))]),
    'short shares bought back': () => trade('Short Stock', [shortShares(80), leg('BTC', 'STOCK', null, price(), 80, '', '2026-11-05', fees())]),
    'covered call': () => trade('Covered Call', [bought(100), openCall()]),
    'covered call, expired': () => trade('Covered Call', [bought(100), oldCall()]),
    'wheel, covered': () => trade('Wheel', [...assignedPut(), openCall()]),
    'wheel, uncovered': () => trade('Wheel', assignedPut()),
    'wheel, called away': () => trade('Wheel', [...assignedPut(), oldCall(), shares('STC', 60, 100, '2026-11-20', assigned)]),
    PMCC: () => trade("Poor Man's Covered Call", [leg('BTO', 'CALL', 40, 12, 1, '2027-12-17', '2026-09-02', fees()), oldCall(), openCall()]),
    collar: () => trade('Collar', [bought(100), leg('BTO', 'PUT', 40, premium(), 1, LATER, '2026-11-02'), openCall()])
}
/** Never moved by a dividend. */
const UNTOUCHED = ['cashFlow', 'status', 'lifecycleStatus', 'openedDate', 'closedDate', 'daysHeld', 'maxRisk', 'maxRiskLabel', 'capitalAtRisk',
    'totalCredit', 'totalDebit', 'totalFees', 'wheelCoverage', 'longCallCarryingValue']
const UNTOUCHED_TOTALS = ['unrealizedPL', 'collateralAtRisk', 'pendingPremium', 'wheelAssignedPremium', 'closedTrades', 'activePositions',
    'awaitingCoveragePositions', 'totalMaxRisk']

interface Payment { date: string; amount: number }
const payments = (): Payment[] => Array.from({ length: int(0, 4) }, () => ({
    date: `2026-${String(int(9, 12)).padStart(2, '0')}-${String(int(1, 21)).padStart(2, '0')}`,
    amount: random() < 0.3 ? -cents(0.01, 40) : cents(0.01, 90)
}))
const total = <T>(items: Iterable<T>, value: (item: T) => number): number => [...items].reduce((sum, item) => sum + value(item), 0)
const amountOf = ({ amount }: Payment) => amount

function randomBook() {
    const kinds = Array.from({ length: int(1, 6) }, () => pick(Object.keys(POSITIONS)))
    const plain: Array<Record<string, unknown>> = kinds.map((kind, index) => ({ ...POSITIONS[kind](), ticker: `T${index % 3}` }))
    const dividends = kinds.map(payments)
    const options = {
        quotes: random() < 0.8 ? { T0: price(), T1: price(), T2: price() } : {},
        optionValues: Object.fromEntries(plain.filter(() => random() < 0.4).map(({ id }) => [String(id), cents(-300, 300)]))
    }
    const [before, after] = [createContext(options), createContext(options)]
    return {
        kinds, dividends, before, after,
        statsBefore: before.stats(plain), statsAfter: after.stats(plain.map((item, index) => ({ ...item, dividends: dividends[index] })))
    }
}

function checkTrades({ kinds, dividends, before, after }: ReturnType<typeof randomBook>) {
    kinds.forEach((kind, index) => {
        const [old, now] = [before.trades[index], after.trades[index]]
        const paid = total(dividends[index], amountOf)
        const what = `${kind}, dividends ${JSON.stringify(dividends[index])}`
        for (const field of UNTOUCHED) expect(now[field], `${field}: ${what}`).toEqual(old[field])
        expect(now.pl - old.pl, `pl: ${what}`).toBeCloseTo(paid, 2)
        expect(after.calculateRealizedPL(now) - before.calculateRealizedPL(old), `realized: ${what}`).toBeCloseTo(paid, 2)
        if (typeof old.effectiveCostBasis === 'number') {
            expect(old.effectiveCostBasis - now.effectiveCostBasis, `effective basis: ${what}`).toBeCloseTo(paid, 2)
        }
        if (typeof old.unrealizedPL === 'number') expect(now.unrealizedPL - old.unrealizedPL, `gain of the position: ${what}`).toBeCloseTo(paid, 2)
        const { realizedByDate, dividendsByDate, realizedTotal } = after.summarizeLegRealization(now)
        expect(total<number>(realizedByDate.values(), Number), `by date: ${what}`).toBeCloseTo(realizedTotal, 2)
        expect(total<number>(dividendsByDate.values(), Number), `dividends by date: ${what}`).toBeCloseTo(paid, 2)
        if (['Closed', 'Expired'].includes(now.status)) expect(now.pl, `closed: ${what}`).toBeCloseTo(realizedTotal, 2)
    })
}

function checkTotals({ kinds, dividends, statsBefore, statsAfter }: ReturnType<typeof randomBook>) {
    const what = kinds.join(', ')
    const paid = total(dividends.flat(), amountOf)
    for (const field of UNTOUCHED_TOTALS) expect(statsAfter[field], `${field}: ${what}`).toBeCloseTo(statsBefore[field], 2)
    expect(statsAfter.dividendIncome, what).toBeCloseTo(paid, 2)
    expect(statsAfter.realizedPL - statsBefore.realizedPL, what).toBeCloseTo(paid, 2)
    expect(statsAfter.closedTradesPL - statsBefore.closedTradesPL, what).toBeCloseTo(statsAfter.closedDividendIncome, 2)
    expect(statsAfter.closedTradesPL + statsAfter.wheelAssignedPremium + statsAfter.openTradeRealizedPL, what).toBeCloseTo(statsAfter.realizedPL, 2)
    for (const [column, field] of [['realizedPL', 'realizedPL'], ['unrealizedPL', 'unrealizedPL'], ['dividends', 'dividendIncome']]) {
        expect(total<Record<string, number>>(statsAfter.tickerPL, row => row[column]), `ticker ${column}: ${what}`).toBeCloseTo(statsAfter[field], 2)
    }
}

/** October and November. */
function checkPeriod({ kinds, dividends, before, after, statsBefore, statsAfter }: ReturnType<typeof randomBook>) {
    const window = { start: new Date(2026, 9, 1), end: new Date(2026, 10, 30, 23, 59) }
    const scope = (context: typeof after, stats: typeof statsAfter) => scopeRealizedToRange.call(
        { ...context, cumulativePLRange: '3M', getCumulativePLRangeWindow: () => window } as never, stats.tickerPL)
    const paid = total(dividends.flat().filter(({ date }) => date >= '2026-10-01' && date <= '2026-11-30'), amountOf)
    const [old, now] = [scope(before, statsBefore), scope(after, statsAfter)]
    expect(total(now, row => row.dividends), kinds.join(', ')).toBeCloseTo(paid, 2)
    expect(total(now, row => row.realizedPL) - total(old, row => row.realizedPL), kinds.join(', ')).toBeCloseTo(paid, 2)
}

it('a dividend moves only the figures it belongs to, by its amount', () => {
    const seen = new Set<string>()
    for (let count = 0; count < BOOKS; count++) {
        const book = randomBook()
        book.kinds.forEach(kind => seen.add(kind))
        checkTrades(book)
        checkTotals(book)
        checkPeriod(book)
    }
    expect([...seen].sort()).toEqual(Object.keys(POSITIONS).sort())
}, 30000)
