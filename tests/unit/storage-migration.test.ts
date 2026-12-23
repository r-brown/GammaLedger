import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeWatchlist, parseStorageSchema } from '../../src/core/migration'
import { CURRENT_STORAGE_VERSION } from '../../src/core/config'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-22T18:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

const read = (raw: unknown) => parseStorageSchema(raw) as unknown as Record<string, unknown> & { trades: Record<string, unknown>[] }

describe('reading a database', () => {
    it('reads the oldest format, a bare list of trades with old field names', () => {
        expect(read([{ ticker: 'XYZ', entryDate: '2026-11-02', exitDate: '2026-11-10', legs: [{ tradeType: 'STO', type: 'PUT' }, { order: 'BTC', type: 'PUT' }] }])).toEqual({
            version: CURRENT_STORAGE_VERSION,
            exportDate: '2026-12-22T18:00:00.000Z',
            trades: [{
                id: 'legacy-0', ticker: 'XYZ', openedDate: '2026-11-02', closedDate: '2026-11-10',
                legs: [{ id: 'legacy-0-leg-0', orderType: 'STO', type: 'PUT' }, { id: 'legacy-0-leg-1', orderType: 'BTC', type: 'PUT' }]
            }]
        })
    })

    it.each([[undefined], ['1'], ['abc'], [0], [{}]])('brings version %s up to the current one and keeps its export date', (version) => {
        const result = read({ version, exportDate: '2026-01-01', trades: [{ id: 'T1' }] })
        expect(result).toMatchObject({ version: CURRENT_STORAGE_VERSION, exportDate: '2026-01-01', trades: [{ id: 'T1', legs: [] }] })
    })

    it('uses the time of the save when there is no export date', () => {
        expect(read({ timestamp: '2026-05-05T10:00:00Z', trades: [] }).exportDate).toBe('2026-05-05T10:00:00Z')
    })

    it('keeps fields it does not know, such as the file name', () => {
        expect(read({ fileName: 'my.json', trades: [{ id: 'T1', custom: 7 }] })).toMatchObject({ fileName: 'my.json', trades: [{ custom: 7 }] })
    })

    it('gives trades with the same id an id of their own, avoiding ids in use', () => {
        const result = read({ trades: [{ id: 'A' }, { id: 'A' }, { id: 'A-dup-2' }, { id: 'A' }] })
        expect(result.trades.map(trade => trade.id)).toEqual(['A', 'A-dup-3', 'A-dup-2', 'A-dup-4'])
        expect(result._migrationRepairs).toEqual({ duplicateTradeIds: 2 })
    })

    it('forgets repairs reported by an earlier load', () => {
        expect(read({ _migrationRepairs: { duplicateTradeIds: 3 }, trades: [] })._migrationRepairs).toBeUndefined()
    })

    it.each([['text', 'hello'], ['nothing', null], ['no trades', {}], ['trades that are not a list', { trades: 'x' }], ['a trade that is no object', { trades: [5] }], ['legs that are no objects', [{ legs: [1] }]]])('rejects %s', (_, raw) => {
        expect(() => read(raw)).toThrow(/^Invalid database import: /)
    })

    it.each([
        ['order type', { orderType: 'HOLD' }], ['contract type', { type: 'WARRANT' }], ['multiplier', { multiplier: 0 }]
    ])('rejects a leg with an impossible %s rather than guessing', (_, leg) => {
        expect(() => read([{ legs: [leg] }])).toThrow(/^Invalid database import: /)
    })

    it('reads numbers written as text, in both decimal styles', () => {
        const [trade] = read([{ legs: [{ strike: ' 1,250.50 ', premium: '1.250,50', fees: '0,65', quantity: '', underlyingPrice: null }] }]).trades
        expect(trade.legs).toMatchObject([{ strike: 1250.5, premium: 1250.5, fees: 0.65, underlyingPrice: null }])
        expect((trade.legs as Record<string, unknown>[])[0].quantity).toBeUndefined()
    })

    it('never lets a damaged watchlist block the trades', () => {
        expect(read({ trades: [{ id: 'T1' }], watchlist: 'broken' })).toMatchObject({ trades: [{ id: 'T1' }], watchlist: [] })
    })
})

describe('watchlist', () => {
    it('is empty when it is not a list', () => expect(normalizeWatchlist({ ticker: 'XYZ' })).toEqual([]))

    it('keeps one entry per ticker and drops values that make no sense', () => {
        expect(normalizeWatchlist([
            { ticker: ' xyz ', rating: 5, notes: 'n', addedDate: '2026-01-01', targetPrice: 12.5, targetDirection: 'up', tags: [' a ', '', 3] },
            { ticker: 'XYZ', rating: 1 }, null, 'ABC', {}, { ticker: '' },
            { ticker: 'ABC', rating: 9, notes: 4, addedDate: 5, targetPrice: -1, targetDirection: 'sideways' },
            { ticker: 'DEF', rating: 2.5, targetPrice: '12', targetDirection: 'down' }
        ])).toEqual([
            { ticker: 'XYZ', rating: 5, notes: 'n', addedDate: '2026-01-01', targetPrice: 12.5, targetDirection: 'up', tags: ['a'] },
            { ticker: 'ABC', rating: null, notes: '', addedDate: '', targetPrice: null, targetDirection: undefined },
            { ticker: 'DEF', rating: null, notes: '', addedDate: '', targetPrice: null, targetDirection: 'down' }
        ])
    })
})
