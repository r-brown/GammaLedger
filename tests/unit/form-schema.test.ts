// What the trade form accepts, and what it says otherwise.
import { describe, expect, it } from 'vitest'
import { LegFormInputSchema, NormalizedLegInputSchema, TradeFormInputSchema, formatZodIssues } from '../../src/core/schema'

const leg = (changes: Record<string, unknown> = {}) => LegFormInputSchema.safeParse({
    id: 'L1', orderType: 'STO', type: 'PUT', quantity: '2', multiplier: '100', executionDate: '2026-11-02', expirationDate: '', strike: '50', premium: '2.5', fees: '', underlyingPrice: '', ...changes
})
const problem = (result: ReturnType<typeof leg>) => (result.success ? '' : formatZodIssues(result.error))

describe('a leg in the trade form', () => {
    it('is read with empty prices unknown and empty fees zero', () => {
        expect(leg().data).toEqual({ id: 'L1', orderType: 'STO', type: 'PUT', quantity: 2, multiplier: 100, executionDate: '2026-11-02', expirationDate: '', strike: 50, premium: 2.5, fees: 0, underlyingPrice: null })
    })

    it('may have negative fees, a rebate', () => expect(leg({ fees: '-0.3' }).data?.fees).toBe(-0.3))

    it('ignores a date that does not exist', () => expect(leg({ executionDate: 'soon' }).data?.executionDate).toBe(''))

    it.each([
        [{ quantity: '' }, 'quantity: Quantity must be a valid number.'],
        [{ quantity: '1.5' }, 'quantity: Quantity must be a valid number.'],
        [{ quantity: ' ' }, 'quantity: Quantity must be a valid number.'],
        [{ quantity: '0' }, 'quantity: Quantity must be greater than 0.'],
        [{ strike: '-1' }, 'strike: Strike cannot be negative.'],
        [{ premium: '-1' }, 'premium: Premium cannot be negative.'],
        [{ id: ' ' }, 'id: This field is required.']
    ])('with %j is refused with a reason', (changes, reason) => expect(problem(leg(changes))).toContain(reason))

    it('can be named in the message', () => {
        const result = leg({ strike: '-1' })
        expect(result.success ? '' : formatZodIssues(result.error, 'Leg 2')).toBe('Leg 2: Strike cannot be negative.')
    })
})

it('a trade needs a ticker and a strategy', () => {
    const trade = { ticker: ' xyz ', strategy: 'Wheel', underlyingType: 'Stock', tradeStatus: '', exitReason: null, notes: ' n ' }
    expect(TradeFormInputSchema.parse(trade)).toMatchObject({ ticker: 'XYZ', exitReason: '', notes: 'n' })
    const result = TradeFormInputSchema.safeParse({ ...trade, ticker: '', strategy: '' })
    expect(result.success ? '' : formatZodIssues(result.error)).toBe('ticker: Ticker is required.\nstrategy: Strategy is required.')
})

it('a stored leg keeps unknown numbers unknown', () => {
    expect(NormalizedLegInputSchema.parse({ quantity: '  ', strike: 'x', premium: '1_000', externalId: null, executionDate: '' })).toEqual({ quantity: undefined, strike: undefined, premium: 1000, externalId: null, executionDate: '', expirationDate: '' })
})
