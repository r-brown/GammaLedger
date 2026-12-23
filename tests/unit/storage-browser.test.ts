// @vitest-environment jsdom
// The copy of the database kept in this browser: it must never be lost without the user knowing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markUnsavedChanges } from '../../src/ui/notifications'
import { DATABASE, RECOVERY, closedPut, createApp, soldPut } from './helpers/app'

const OLD_KEY = 'GammaLedgerTrades'
const stored = () => JSON.parse(localStorage.getItem(DATABASE) || 'null')

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

describe('saving', () => {
    it('and loading again gives the same trades, watchlist and file name', async () => {
        const app = createApp()
        app.stats([soldPut(), closedPut()])
        app.watchlist = [{ ticker: 'ABC', rating: 4, notes: 'n', addedDate: '2026-01-01', targetPrice: null }]
        app.saveToStorage({ fileName: 'mine.json' })

        const next = createApp()
        expect(await next.loadFromStorage()).toBe(true)
        expect(next.trades.map((trade: { id: string; status: string; pl: number }) => [trade.id, trade.status, trade.pl])).toEqual([['T1', 'Open', app.trades[0].pl], ['T2', 'Closed', 148]])
        expect(next.watchlist).toMatchObject([{ ticker: 'ABC', rating: 4 }])
        expect(next.currentFileName).toBe('mine.json')
        expect(next.hasUnsavedChanges).toBe(false)
    })

    it('stores what the user entered, not what the app calculated from it', () => {
        const app = createApp()
        app.stats([closedPut()])
        app.saveToStorage()
        expect(stored().trades[0]).not.toHaveProperty('pl')
        expect(stored().trades[0]).not.toHaveProperty('roi')
        expect(stored().trades[0].legs[1]).toMatchObject({ orderType: 'BTC', premium: 0.5, fees: 1 })
        expect(stored().fileName).toBe('Unsaved Database')
    })

    it('removes the copies of older versions only after the new one is saved', () => {
        const app = createApp()
        app.stats([soldPut()])
        localStorage.setItem(OLD_KEY, '[]')
        const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('no', 'SecurityError') })
        app.saveToStorage()
        expect(localStorage.getItem(OLD_KEY)).toBe('[]')
        blocked.mockRestore()
        app.saveToStorage()
        expect(localStorage.getItem(OLD_KEY)).toBeNull()
    })

    it('tells the user when the browser refuses to store the data', () => {
        const app = createApp()
        app.stats([soldPut()])
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('no', 'SecurityError') })
        app.saveToStorage()
        expect(app.notices).toEqual([expect.stringMatching(/^error: Your changes were not saved in this browser.*Save Database/)])
    })

    it('tells the user when the data cannot be saved, and keeps the last good copy', () => {
        const app = createApp()
        app.stats([soldPut()])
        app.saveToStorage()
        const good = localStorage.getItem(DATABASE)
        app.trades[0].legs[0].type = 'WARRANT'
        app.saveToStorage()
        expect(localStorage.getItem(DATABASE)).toBe(good)
        expect(app.notices).toEqual([expect.stringMatching(/^error: Your changes were not saved in this browser.*type/)])
    })
})

describe('changes that are not in a file yet', () => {
    it('are still marked as unsaved after a reload, until they are saved', async () => {
        const app = createApp()
        app.stats([soldPut()])
        app.saveToStorage()
        markUnsavedChanges.call(app as never)

        const next = createApp()
        await next.loadFromStorage()
        expect(next.hasUnsavedChanges).toBe(true)
        next.processLoadedData([closedPut()])

        const last = createApp()
        await last.loadFromStorage()
        expect(last.hasUnsavedChanges).toBe(false)
    })
})

describe('loading', () => {
    it('finds nothing in a new browser', async () => {
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(false)
        expect(app.notices).toEqual([])
    })

    it('keeps an empty database empty, so no sample data appears', async () => {
        localStorage.setItem(DATABASE, JSON.stringify({ trades: [] }))
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(true)
        expect(app.trades).toEqual([])
        expect(app.currentFileName).toBeNull()
    })

    it.each([['cut off', '{"trades":[{"id"'], ['without trades', '{}'], ['with trades that are no list', '{"trades":{"a":1}}'], ['with an impossible leg', '{"trades":[{"id":"T1","legs":[{"type":"WARRANT"}]}]}']])('keeps a copy of a database that is %s, and says so', async (_, text) => {
        localStorage.setItem(DATABASE, text)
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(true)
        expect(localStorage.getItem(RECOVERY)).toBe(text)
        expect(app.trades).toEqual([])
        expect(app.notices).toEqual([expect.stringMatching(/^error: Your saved database could not be opened.*A copy was kept/)])
    })

    it('does not claim a copy was kept when there was no room for it', async () => {
        localStorage.setItem(DATABASE, '{')
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('no', 'SecurityError') })
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(true)
        expect(app.notices[0]).not.toContain('A copy was kept')
    })

    it('repairs trades that share an id, saves the repair and tells the user', async () => {
        localStorage.setItem(DATABASE, JSON.stringify({ trades: [soldPut('A'), soldPut('A'), soldPut('A')] }))
        const app = createApp()
        await app.loadFromStorage()
        expect(app.hasUnsavedChanges).toBe(true)
        expect(stored().trades.map((trade: { id: string }) => trade.id)).toEqual(['A', 'A-dup-2', 'A-dup-3'])
        expect(app.notices).toEqual([expect.stringMatching(/^warning: 2 duplicate trade IDs repaired/)])
    })

    it('shows the old "trade reasoning" text as notes, unless there are notes', async () => {
        localStorage.setItem(DATABASE, JSON.stringify([soldPut('A', { tradeReasoning: 'why' }), soldPut('B', { tradeReasoning: 'why', notes: 'mine' })]))
        const app = createApp()
        await app.loadFromStorage()
        expect(app.trades.map((trade: { notes: string }) => trade.notes)).toEqual(['why', 'mine'])
    })
})

describe('data of an older version', () => {
    it.each([['a list', [soldPut()]], ['a database', { trades: [soldPut()] }]])('stored as %s is taken over', async (_, data) => {
        localStorage.setItem(OLD_KEY, JSON.stringify(data))
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(true)
        expect(app.trades).toMatchObject([{ id: 'T1', status: 'Open' }])
        expect(stored().trades).toHaveLength(1)
        expect(localStorage.getItem(OLD_KEY)).toBeNull()
    })

    it('repairs trades that share an id', async () => {
        localStorage.setItem(OLD_KEY, JSON.stringify([soldPut('A', { tradeReasoning: 'why' }), soldPut('A')]))
        const app = createApp()
        await app.loadFromStorage()
        expect(app.trades[0].notes).toBe('why')
        expect(app.notices).toEqual([expect.stringMatching(/^warning: 1 duplicate trade ID repaired/)])
    })

    it('that cannot be read is kept, not replaced by sample data', async () => {
        localStorage.setItem(OLD_KEY, '[{"id"')
        const app = createApp()
        expect(await app.loadFromStorage()).toBe(true)
        expect(localStorage.getItem(RECOVERY)).toBe('[{"id"')
        expect(app.notices).toEqual([expect.stringMatching(/^error: Your saved database could not be opened/)])
    })
})

describe('prices saved with held shares', () => {
    const shares = { id: 'S1', ticker: 'XYZ', strategy: 'Stock Purchase', legs: [{ id: 'S1-L1', orderType: 'BTO', type: 'STOCK', quantity: 100, multiplier: 1, strike: 50, premium: 50, fees: 0, executionDate: '2026-11-02' }] }

    it('come from Schwab before Finnhub, with the time of the quote', () => {
        const app = createApp({ quotes: { XYZ: 52 } })
        app.stats([shares])
        expect(app.getStorageTrades()[0].marketPriceSnapshot).toBe(52)
        app.schwab.quoteCache.set('XYZ', { price: 53, capturedAt: '2026-12-22T17:00:00Z' })
        expect(app.getStorageTrades()[0]).toMatchObject({ marketPriceSnapshot: 53, marketPriceSnapshotAt: '2026-12-22T17:00:00Z' })
        expect(app.trades[0].unrealizedPL).toBe(300)
    })

    it('are not invented: closed trades, options and unknown prices get none', () => {
        const app = createApp({ quotes: { XYZ: 52 } })
        app.stats([closedPut(), soldPut()])
        expect(app.getStorageTrades().map((trade: Record<string, unknown>) => trade.marketPriceSnapshot)).toEqual([undefined, undefined])
        const unknown = createApp()
        unknown.stats([shares, { ...shares, id: 'S2', ticker: '' }])
        expect(unknown.getStorageTrades().map((trade: Record<string, unknown>) => trade.marketPriceSnapshot)).toEqual([undefined, undefined])
    })
})

describe('what is written for a trade', () => {
    it('copies lists and objects, so later edits do not change it', () => {
        const tags = [{ name: 'a' }, 'b']
        const extra = { a: 1 }
        const trade = { id: 'T1', tags, extra, exitReason: null, missing: undefined, legs: [null, 'x', { id: 'L', tradeType: 'STO', consolidatedFrom: ['1'], meta: { b: 2 }, strike: null, externalId: '', importSource: null, gone: undefined }] }
        const copy = createApp().buildTradeStorageSnapshot(trade)
        tags.push('c'); extra.a = 9
        expect(copy).toEqual({ id: 'T1', tags: [{ name: 'a' }, 'b'], extra: { a: 1 }, exitReason: null, legs: [{ id: 'L', orderType: 'STO', consolidatedFrom: ['1'], meta: { b: 2 }, strike: null }] })
    })

    it('always has a list of legs, and nothing is written for nothing', () => {
        const app = createApp()
        expect(app.buildTradeStorageSnapshot({ id: 'A' })).toEqual({ id: 'A', legs: [] })
        expect(app.buildTradeStorageSnapshot({ id: 'A', legs: 'x' })).toEqual({ id: 'A', legs: [] })
        expect(app.buildTradeStorageSnapshot(null)).toBeNull()
        expect(app.buildLegStorageSnapshot(null)).toBeNull()
        app.trades = null
        expect(app.getStorageTrades()).toEqual([])
    })
})
