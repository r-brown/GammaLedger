// CSV files have no order numbers, so an order already in the journal is recognized by its contents.
import { describe, expect, it } from 'vitest'
import { createContext, type TestContext } from './helpers/context'

type Row = { on?: string; action?: 'STO' | 'BTC'; quantity?: number; price?: number; expires?: string }
type Leg = { orderType: string; quantity: number; premium: number; executionDate: string; expirationDate: string; id: string }

const amount = ({ action = 'STO', quantity = 1, price = 2 }: Row) => (action === 'STO' ? 1 : -1) * quantity * price * 100
const BROKERS = {
    Schwab: {
        parser: 'parseSchwabCsv',
        header: '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
        line: (row: Row) => {
            const { on = '11/02/2026', action = 'STO', quantity = 1, price = 2, expires = '12/18/2026' } = row
            return `"${on}","${action === 'STO' ? 'Sell to Open' : 'Buy to Close'}","XYZ ${expires} 50.00 P","PUT","${quantity}","$${price}","","$${amount(row)}"`
        }
    },
    Robinhood: {
        parser: 'parseRobinhoodCsv',
        header: '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
        line: (row: Row) => {
            const { on = '11/02/2026', action = 'STO', quantity = 1, price = 2, expires = '12/18/2026' } = row
            return `"${on}","${on}","${on}","XYZ","XYZ ${expires} Put $50.00","${action}","${quantity}","$${price}","$${amount(row)}"`
        }
    }
}

/** Imports a file into the journal, as the import page does. */
function importRows(context: TestContext, broker: keyof typeof BROKERS, rows: Row[]) {
    const { parser, line, header } = BROKERS[broker]
    const result = context.buildRobinhoodImportPayload(context[parser]([header, ...rows.map(line)].join('\n')), { batchId: 'B' })
    const updated = context.trades.map((trade: { id: string; legs: Leg[] }) =>
        ({ ...trade, legs: [...trade.legs, ...(result.updates.get(trade.id) ?? [])] }))
    context.stats([...updated, ...result.newTrades])
    return result
}
const legs = (context: TestContext): Leg[] => context.trades.flatMap((trade: { legs: Leg[] }) => trade.legs)
const fills = (context: TestContext) => legs(context).map(leg => `${leg.orderType} ${leg.quantity} @ ${leg.premium}`)
const reviews = (context: TestContext) => context.trades.filter((trade: { importReview?: boolean }) => trade.importReview)

describe.each(['Schwab', 'Robinhood'] as const)('%s file', (broker) => {
    it('imported twice: an order filled in two parts is added once', () => {
        const context = createContext()
        importRows(context, broker, [{ price: 2 }, { price: 2.1 }])
        const again = importRows(context, broker, [{ price: 2 }, { price: 2.1 }])
        expect(fills(context)).toEqual(['STO 2 @ 2.05'])
        expect(again.stats.duplicateLegs).toBe(2)
    })

    it('a later export with a newer order on top adds only that order', () => {
        const context = createContext()
        importRows(context, broker, [{ price: 2 }])
        importRows(context, broker, [{ on: '11/09/2026', price: 3 }, { price: 2 }])
        expect(fills(context)).toEqual(['STO 1 @ 2', 'STO 1 @ 3'])
        expect(reviews(context)).toEqual([])
    })

    it('a second export on the same day adds the new order, not the old one', () => {
        const context = createContext()
        importRows(context, broker, [{ price: 2 }])
        importRows(context, broker, [{ price: 2.1 }, { price: 2 }])
        expect(fills(context)).toEqual(['STO 1 @ 2', 'STO 1 @ 2.1'])
        expect(reviews(context)).toEqual([])
    })

    it('another expiration is another order', () => {
        const context = createContext()
        importRows(context, broker, [{ price: 2 }])
        importRows(context, broker, [{ price: 3, expires: '01/15/2027' }])
        expect(legs(context).map(leg => leg.expirationDate)).toEqual(['2026-12-18', '2027-01-15'])
        expect(new Set(legs(context).map(leg => leg.id)).size).toBe(2)
    })
})

describe('orders already in the journal', () => {
    it('two equal orders on one day are two orders', () => {
        const context = createContext()
        importRows(context, 'Schwab', [{}, {}])
        expect(fills(context)).toEqual(['STO 2 @ 2'])
        importRows(context, 'Schwab', [{}, {}, {}])
        expect(fills(context)).toEqual(['STO 2 @ 2', 'STO 1 @ 2'])
    })

    it('finds the parts of a combined order among new orders of the day: 2 + 2.1 + 3 + 2 x 2.5 = 12.1', () => {
        const context = createContext()
        importRows(context, 'Schwab', [{ price: 2 }, { price: 2.1 }])
        importRows(context, 'Schwab', [{ price: 3 }, { price: 2 }, { price: 2.5, quantity: 2 }, { price: 2.1 }])
        expect(legs(context).reduce((sum, leg) => sum + leg.quantity * leg.premium, 0)).toBeCloseTo(12.1)
        expect(reviews(context)).toEqual([])
    })

    it('recognizes a close split over two positions', () => {
        const context = createContext()
        const opened: Row[] = [{ on: '11/03/2026', price: 3 }, { on: '11/02/2026', quantity: 2 }]
        importRows(context, 'Schwab', [opened[1]])
        importRows(context, 'Schwab', opened)
        const all: Row[] = [{ on: '11/10/2026', action: 'BTC', quantity: 3, price: 0.5 }, ...opened]
        importRows(context, 'Schwab', all)
        expect(fills(context)).toEqual(['STO 2 @ 2', 'BTC 2 @ 0.5', 'STO 1 @ 3', 'BTC 1 @ 0.5'])
        const again = importRows(context, 'Schwab', [{ on: '12/01/2026', expires: '01/15/2027' }, ...all])
        expect(fills(context)).toEqual(['STO 2 @ 2', 'BTC 2 @ 0.5', 'STO 1 @ 3', 'BTC 1 @ 0.5', 'STO 1 @ 2'])
        expect(again.stats.duplicateLegs).toBe(3)
    })

    it('does not mistake an order of another broker for the same order', () => {
        const context = createContext()
        importRows(context, 'Schwab', [{}])
        importRows(context, 'Robinhood', [{}])
        expect(legs(context)).toHaveLength(2)
        expect(reviews(context)).toEqual([])
    })

    it('stays fast and safe with many orders of one contract on one day', () => {
        const context = createContext()
        const rows = Array.from({ length: 60 }, (_, i) => ({ price: Number((2 + i * i * 0.01).toFixed(2)) }))
        importRows(context, 'Schwab', rows)
        importRows(context, 'Schwab', rows)
        expect(legs(context)).toHaveLength(1)
        const started = Date.now()
        importRows(context, 'Schwab', [...rows, ...rows.map(({ price }) => ({ price: price + 0.37 }))])
        expect(Date.now() - started).toBeLessThan(3000)
    })
})

describe('orders that may be in the journal', () => {
    // The trade form keeps the id of a leg, but not the id of its order.
    it.each([['price', { premium: 2.4 }], ['quantity', { quantity: 5 }], ['date', { executionDate: '2026-11-03' }], ['strike', { strike: 55 }], ['expiration', { expirationDate: '2027-01-15' }]])(
        'edited %s: the order in the file goes to review', (_field, edit) => {
            const context = createContext()
            importRows(context, 'Schwab', [{}])
            context.stats(context.trades.map((trade: { legs: Leg[] }) =>
                ({ ...trade, legs: trade.legs.map(leg => ({ ...leg, externalId: null, ...edit })) })))
            const again = importRows(context, 'Schwab', [{}])
            expect(reviews(context)).toHaveLength(1)
            const [review] = reviews(context)
            expect(review).toMatchObject({ strategy: 'Import Review', importBatchId: 'B', legs: [{ orderType: 'STO', quantity: 1, premium: 2 }] })
            expect(review.notes).toContain('may already be in your journal')
            expect(again.reviewTradeIds).toEqual([review.id])
            expect(again.stats).toMatchObject({ reviewTradesCreated: 1, tradesCreated: 0, legsAddedToNewTrades: 1 })
        })

    it('an order waiting for review is not added again', () => {
        const context = createContext()
        importRows(context, 'Schwab', [{ price: 2 }])
        importRows(context, 'Schwab', [{ price: 2.4 }])
        expect(reviews(context)).toHaveLength(1)
        importRows(context, 'Schwab', [{ price: 2.4 }])
        expect(legs(context)).toHaveLength(2)
    })

    it('an unclear order does not close a position in the journal', () => {
        const context = createContext()
        importRows(context, 'Schwab', [{ on: '11/09/2026', action: 'BTC', price: 1 }, { quantity: 2 }])
        const result = importRows(context, 'Schwab', [{ on: '11/09/2026', action: 'BTC', price: 1.5 }])
        expect(result.updates.size).toBe(0)
        expect(reviews(context)).toHaveLength(1)
    })
})
