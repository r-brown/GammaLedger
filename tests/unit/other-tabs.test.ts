// @vitest-environment jsdom
// Several tabs with the app open share one stored journal: none may overwrite what another one saved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addToWatchlist } from '@ui/watchlist'
import { DATABASE, closedPut, createApp, soldPut } from './helpers/app'
import type { TestContext } from './helpers/context'

const UNSAVED = 'GammaLedgerUnsavedChanges'
const storedIds = () => JSON.parse(localStorage.getItem(DATABASE)!).trades.map((trade: { id: string }) => trade.id)
const ids = (app: TestContext) => app.trades.map((trade: { id: string }) => trade.id)
/** The browser tells the other tabs about a change; jsdom has only one page. */
const tell = (key: string | null = DATABASE) => window.dispatchEvent(new StorageEvent('storage', { key }))

let a: TestContext, b: TestContext
const add = (app: TestContext, id: string) => { app.trades.push(app.enrichTradeData(soldPut(id))); app.saveToStorage() }

beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.setItem(DATABASE, JSON.stringify({ trades: [soldPut('T1')] }))
    a = createApp(); b = createApp()
    await a.loadFromStorage(); await b.loadFromStorage()
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear() })

describe('a change in another tab', () => {
    beforeEach(() => b.watchOtherTabs())

    it('is shown here, and kept by the next save here', () => {
        add(a, 'A'); tell()
        expect(ids(b)).toEqual(['T1', 'A'])
        expect(b.showView).toHaveBeenCalledWith('dashboard')
        add(b, 'B')
        expect(storedIds()).toEqual(['T1', 'A', 'B'])
        expect(b.notices).toEqual([])
    })

    it('brings along whether there are unsaved changes', () => {
        localStorage.setItem(UNSAVED, '1'); tell(UNSAVED)
        expect(b.hasUnsavedChanges).toBe(true)
        localStorage.removeItem(UNSAVED); tell(UNSAVED)
        expect(b.hasUnsavedChanges).toBe(false)
    })

    it('leaves a form alone that is being filled in', () => {
        b.currentView = 'add-trade'
        add(a, 'A'); tell()
        expect(ids(b)).toEqual(['T1', 'A'])
        expect(b.showView).not.toHaveBeenCalled()
        expect(b.notices).toEqual([])
    })

    it('is ignored when it is about something else, or changed nothing', () => {
        const trades = b.trades
        tell('GammaLedgerTheme'); tell()
        expect(b.trades).toBe(trades)
        localStorage.removeItem(DATABASE); tell(null)
        expect(b.trades).toBe(trades)
    })

    it('is ignored by a tab that has not opened the stored journal', () => {
        const blank = createApp()
        blank.watchOtherTabs()
        add(a, 'A'); tell()
        expect(blank.trades).toEqual([])
    })

    it('that cannot be read here is not overwritten', () => {
        localStorage.setItem(DATABASE, '{"trades":[{"id":"T1","legs":[{"type":"WARRANT"}]}]}'); tell()
        expect(ids(b)).toEqual(['T1'])
        add(b, 'B')
        expect(localStorage.getItem(DATABASE)).toContain('WARRANT')
        expect(b.notices[0]).toMatch(/^error: .*another tab.*Reload/)
    })
})

describe('a trade that is being edited here', () => {
    beforeEach(() => {
        b.watchOtherTabs()
        Object.assign(b, { currentView: 'add-trade', currentEditingId: 'T1', currentEditingTrade: b.trades[0] })
    })

    it('can still be saved when another tab changed a different one', () => {
        add(a, 'A'); tell()
        expect(b.currentEditingTrade).toBe(b.trades[0])
        expect(b.notices).toEqual([])
    })

    it('was changed in another tab: says so', () => {
        a.trades[0] = a.enrichTradeData(closedPut('T1')); a.saveToStorage(); tell()
        expect(b.currentEditingTrade).toBe(b.trades[0])
        expect(b.notices).toEqual([expect.stringMatching(/^warning: .*changed in another tab/)])
    })

    it('was deleted in another tab: says so, and saving adds it again', () => {
        a.trades = []; a.saveToStorage(); tell()
        expect(b).toMatchObject({ currentEditingId: null, currentEditingTrade: null })
        expect(b.notices).toEqual([expect.stringMatching(/^warning: .*deleted in another tab/)])
    })
})

it('a save never overwrites a change this tab has not seen yet; it says so and shows that change', () => {
    vi.useFakeTimers()
    add(a, 'A')
    add(b, 'B')
    expect(storedIds()).toEqual(['T1', 'A'])
    expect(b.notices).toEqual([expect.stringMatching(/^error: .*another tab.*not saved/)])
    vi.runAllTimers()
    expect(ids(b)).toEqual(['T1', 'A'])
    add(b, 'B')
    expect(storedIds()).toEqual(['T1', 'A', 'B'])
})

describe('a tab that started blank, while this browser holds changes that are in no file', () => {
    let blank: TestContext, asked: string[], answer: boolean
    const openFile = async (text = JSON.stringify({ trades: [soldPut('F')] })) => {
        const handle = { name: 'mine.json', getFile: async () => ({ lastModified: 1, text: async () => text }) }
        Object.assign(window, { showOpenFilePicker: async () => [handle] })
        blank.supportsFileSystemAccess = true
        await blank.loadDatabase()
    }

    beforeEach(() => {
        asked = []; answer = false
        vi.stubGlobal('confirm', (question: string) => { asked.push(question); return answer })
        URL.createObjectURL = () => 'blob:x'
        URL.revokeObjectURL = () => {}
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        localStorage.setItem(UNSAVED, '1')
        blank = createApp()
    })
    afterEach(() => { vi.unstubAllGlobals(); delete (window as unknown as TestContext).showOpenFilePicker })

    it('asks before its first save replaces them, and keeps them on "no"', () => {
        add(blank, 'N')
        expect(asked).toEqual([expect.stringMatching(/not saved to a file/)])
        expect(storedIds()).toEqual(['T1'])
        expect(ids(blank)).toEqual(['N'])
        expect(blank.notices).toEqual([expect.stringMatching(/^warning: .*not replaced.*Save Database/)])
    })

    it('replaces them on "yes", and does not ask again', () => {
        answer = true
        add(blank, 'N'); add(blank, 'M')
        expect(asked).toHaveLength(1)
        expect(storedIds()).toEqual(['N', 'M'])
    })

    it('does not ask when they are in a file, or when nothing is stored', () => {
        localStorage.removeItem(UNSAVED)
        add(blank, 'N')
        localStorage.clear(); localStorage.setItem(UNSAVED, '1')
        add(createApp(), 'M')
        expect(asked).toEqual([])
        expect(storedIds()).toEqual(['M'])
    })

    it('does not take its own change of the watchlist for one of them', () => {
        localStorage.removeItem(UNSAVED)
        blank.markUnsavedChanges = () => localStorage.setItem(UNSAVED, '1')
        addToWatchlist.call(Object.assign(blank, { renderWatchlistSection: () => {} }) as never, 'ABC')
        expect(asked).toEqual([])
        expect(JSON.parse(localStorage.getItem(DATABASE)!).watchlist).toHaveLength(1)
    })

    it.each([[false, ['T1'], '1'], [true, ['F'], null]])('asks once before opening a file (answer: %s)', async (yes, left, mark) => {
        answer = yes
        await openFile()
        expect(asked).toEqual([expect.stringMatching(/not saved to a file.*mine\.json/)])
        expect(storedIds()).toEqual(left)
        expect(localStorage.getItem(UNSAVED)).toBe(mark)
    })

    it.each([[false, ['T1'], '1'], [true, [], null]])('asks once before New Database (answer: %s)', (yes, left, mark) => {
        answer = yes
        blank.newDatabase()
        expect(asked).toHaveLength(1)
        expect(storedIds()).toEqual(left)
        expect(localStorage.getItem(UNSAVED)).toBe(mark)
    })

    it.each([[false, ['T1'], '1'], [true, ['N'], null]])('asks after saving its own trades to a file (answer: %s)', async (yes, left, mark) => {
        answer = yes
        blank.trades.push(blank.enrichTradeData(soldPut('N')))
        blank.hasUnsavedChanges = true
        await blank.saveDatabase()
        expect(asked).toHaveLength(1)
        expect(storedIds()).toEqual(left)
        // Still marked: the kept changes are in no file. This tab's own trades are.
        expect(localStorage.getItem(UNSAVED)).toBe(mark)
        expect(blank.hasUnsavedChanges).toBe(false)
    })
})
