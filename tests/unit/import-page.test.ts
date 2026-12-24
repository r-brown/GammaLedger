// @vitest-environment jsdom
// The import page: choosing and dropping files, the review queue, merging and the log.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DATABASE, closedPut, createApp, soldPut } from './helpers/app'
import type { TestContext } from './helpers/context'

const BUTTONS = ['import-ofx-btn', 'import-robinhood-btn', 'import-schwab-btn', 'import-merge-btn', 'import-approve-selected', 'import-discard-selected', 'import-merge-hint-btn', 'trades-merge-btn', 'trades-merge-toggle']
const page = `${BUTTONS.map(id => `<button id="${id}"></button>`).join('')}
    <input type="file" id="import-ofx-input"><input type="file" id="import-robinhood-input"><input type="file" id="import-schwab-input">
    <div id="import-dropzone"></div><div id="import-summary"></div><div id="import-log"></div><div id="import-merge-list"></div><span id="import-merge-hint"></span><span id="import-merge-count"></span>
    <div id="trades-merge-panel"><div id="trades-merge-summary"></div><div id="trades-merge-groups"></div></div>
    <table><tr><th class="trade-select-header"><input type="checkbox" id="trades-select-all"></th></tr><tr><td class="trade-select-cell"><input type="checkbox" class="trade-merge-checkbox" data-trade-id="T1"></td></tr></table>`

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T
const click = (id: string) => $(id).click()
const text = (id: string) => $(id).textContent!.replace(/\s+/g, ' ').trim()
const ids = (app: TestContext) => app.trades.map((trade: { id: string }) => trade.id)
const messages = (app: TestContext) => app.importLog.map((entry: { message: string }) => entry.message)

beforeEach(() => { document.body.innerHTML = page; vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

function openPage(trades: Record<string, unknown>[] = []) {
    const app = createApp()
    app.stats(trades)
    app.currentFilteredTrades = app.trades
    app.setupImportControls()
    return app
}

const OFX = '<OFX><INVTRANLIST><BUYSTOCK><INVBUY><INVTRAN><FITID>1</FITID><DTTRADE>20261102</DTTRADE></INVTRAN><SECID><UNIQUEID>S</UNIQUEID></SECID><UNITS>10</UNITS><UNITPRICE>20</UNITPRICE></INVBUY><BUYTYPE>BUY</BUYTYPE></BUYSTOCK></INVTRANLIST><SECLIST><STOCKINFO><SECINFO><SECID><UNIQUEID>S</UNIQUEID></SECID><TICKER>OFXX</TICKER></SECINFO></STOCKINFO></SECLIST></OFX>'
const SCHWAB = '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"\n"11/02/2026","Buy","SCHW","","10","$20.00","",""\n"11/02/2026","Journal","","","","","",""'
const ROBINHOOD = 'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n11/2/2026,11/2/2026,11/3/2026,HOOD,Hood,Buy,10,$20.00,($200.00)'

const file = (name: string, content: string) => new File([content], name)
function choose(id: string, chosen: File | null) {
    const input = $(id)
    Object.defineProperty(input, 'files', { configurable: true, value: chosen ? [chosen] : [] })
    input.dispatchEvent(new Event('change'))
}
function drop(files: File[]) {
    const event = new Event('drop', { cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files } })
    $('import-dropzone').dispatchEvent(event)
}

describe('choosing a file', () => {
    const kinds = [['import-ofx', OFX, 'OFXX', 'OFX'], ['import-schwab', SCHWAB, 'SCHW', 'SCHWAB'], ['import-robinhood', ROBINHOOD, 'HOOD', 'RH']] as const

    it.each(kinds)('%s imports it, saves it and shows the result', async (id, content, ticker, batch) => {
        const app = openPage()
        const opened = vi.spyOn($(`${id}-input`), 'click')
        click(`${id}-btn`)
        expect(opened).toHaveBeenCalled()
        choose(`${id}-input`, file('mine.x', content))
        await vi.waitFor(() => expect(app.hideLoadingIndicator).toHaveBeenCalled())
        // The app calls held shares "Assigned", however they were bought.
        expect(app.trades).toMatchObject([{ ticker, status: 'Assigned', importBatchId: expect.stringMatching(new RegExp(`^${batch}-`)) }])
        expect(JSON.parse(localStorage.getItem(DATABASE)!).trades).toHaveLength(1)
        expect(app.hasUnsavedChanges).toBe(true)
        expect(text('import-summary')).toMatch(/^mine\.x .*\d Transactions processed 1 Trades created 0 Trades updated/)
    })

    it.each(kinds)('%s says why a file cannot be read', async (id) => {
        const app = openPage()
        choose(`${id}-input`, null)
        choose(`${id}-input`, file('bad.x', 'nonsense'))
        await vi.waitFor(() => expect(app.hideLoadingIndicator).toHaveBeenCalled())
        expect(app.trades).toEqual([])
        expect(app.notices).toEqual([expect.stringMatching(/^error: Failed to import .*: Invalid/)])
        expect(messages(app)[0]).toMatch(/^Failed to import bad\.x: Invalid/)
    })

    it('needs a file', async () => {
        const app = openPage()
        await expect(app.importOfxFile(null)).rejects.toThrow('No file selected')
        await expect(app.importRobinhoodCsvFile(null)).rejects.toThrow('No file selected')
        await expect(app.importSchwabCsvFile(null)).rejects.toThrow('No file selected')
    })
})

describe('dropping a file', () => {
    beforeEach(() => {
        vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (item: File) => this.files.push(item) } })
        Object.defineProperty($('import-ofx-input'), 'files', { configurable: true, writable: true, value: [] })
    })

    it.each([['a.QFX', OFX, 'OFXX'], ['a.csv', SCHWAB, 'SCHW'], ['a.csv', ROBINHOOD, 'HOOD']])('%s goes to the right reader', async (name, content, ticker) => {
        const app = openPage()
        drop([file(name, content)])
        await vi.waitFor(() => expect(app.trades).toMatchObject([{ ticker }]))
    })

    it('opens the column mapper for an unknown CSV file', async () => {
        HTMLDialogElement.prototype.showModal = vi.fn()
        openPage()
        drop([file('a.csv', 'Date,Action\n1,2')])
        await vi.waitFor(() => expect(document.getElementById('csv-mapper-dialog')).not.toBeNull())
    })

    it('says why a file cannot be used', async () => {
        const app = openPage()
        drop([])
        drop([file('a.pdf', '')])
        expect(app.notices).toEqual([expect.stringMatching(/^error: Unsupported file type/)])
        drop([file('a.csv', 'Activity Date,Trans Code\n1,2')])
        await vi.waitFor(() => expect(app.notices[1]).toMatch(/^error: Failed to import CSV: Invalid Robinhood CSV: missing headers/))
    })

    it('marks the area while a file is over it', () => {
        openPage()
        const zone = $('import-dropzone')
        zone.dispatchEvent(new Event('dragover'))
        expect(zone.className).toBe('is-drag-over')
        zone.dispatchEvent(new Event('dragleave'))
        expect(zone.className).toBe('')
    })
})

it('importing the same OFX file again changes nothing; a closing order updates the trade', async () => {
    const app = openPage()
    await app.importOfxContent(OFX)
    await app.importOfxContent(OFX)
    expect(app.trades).toHaveLength(1)
    expect(app.notices[1]).toBe('info: OFX import completed. No changes detected.')
    const sale = OFX.replaceAll('BUYSTOCK', 'SELLSTOCK').replaceAll('INVBUY', 'INVSELL').replace('<BUYTYPE>BUY</BUYTYPE>', '<SELLTYPE>SELL</SELLTYPE>').replace('<FITID>1', '<FITID>2').replace('20261102', '20261110').replace('>20<', '>25<')
    await app.importOfxContent(sale)
    // 10 x (25 - 20) = 50
    expect(app.trades).toMatchObject([{ status: 'Closed', pl: 50, notes: expect.stringContaining('Existing trade updated from OFX import.') }])
    expect(app.notices[2]).toBe('success: OFX import completed: 1 trade updated.')
})

it('importing the same CSV file again changes nothing; a closing order updates the trade', async () => {
    const app = openPage()
    await app.importRobinhoodCsvContent(ROBINHOOD)
    await app.importRobinhoodCsvContent(ROBINHOOD)
    expect(app.trades).toHaveLength(1)
    expect(app.notices[1]).toMatch(/^info: No new trades or updates/)
    await app.importRobinhoodCsvContent(ROBINHOOD.replace('Buy', 'Sell').replaceAll('11/2/2026', '11/10/2026').replace('$20.00', '$25.00').replace('($200.00)', '$250.00'))
    expect(app.trades).toMatchObject([{ status: 'Closed', pl: 50, notes: expect.stringContaining('Existing trade updated from Robinhood CSV import.') }])
    expect(app.notices[2]).toBe('success: Robinhood import complete: 1 trade updated.')
})

it('shows the summary, the queue and the log only when they have content', () => {
    for (const id of ['import-summary', 'import-log', 'import-merge-list']) {
        const section = document.createElement('section')
        $(id).replaceWith(section)
        section.append(Object.assign(document.createElement('div'), { id }))
    }
    const shown = () => ['import-summary', 'import-merge-list', 'import-log'].map(id => !$(id).closest('section')!.hidden)
    const app = openPage()
    app.renderImportLog()
    app.renderImportSummary()
    app.refreshImportMergeList()
    expect(shown()).toEqual([false, false, false])
    app.appendImportLog({ message: 'Read 1 file.' })
    app.importSummary = { stats: {}, timestamp: new Date() }
    app.renderImportSummary()
    app.stats([{ ...soldPut('A'), importReview: true }])
    app.getImportReviewTrades = () => app.trades
    app.refreshImportMergeList()
    expect(shown()).toEqual([true, true, true])
})

describe('the review queue', () => {
    const waiting = (id: string, changes = {}) => soldPut(id, { importReview: true, importBatchId: 'RH-1', openedDate: '2026-11-02', ...changes })
    const card = (id: string) => document.querySelector(`.import-merge-card[data-trade-id="${id}"]`)!
    const tick = (id: string, checked = true) => {
        const box = card(id).querySelector('input')!
        box.checked = checked
        box.dispatchEvent(new Event('change'))
    }
    const press = (id: string, action: string) => card(id).querySelector<HTMLButtonElement>(`.import-merge-card__${action}`)!.click()

    it('shows what waits, and where it came from', () => {
        const many = waiting('C', { importBatchId: 'OFX-1' })
        many.legs = Array.from({ length: 5 }, (_, i) => ({ ...many.legs[0], id: `L${i}` }))
        const manual = waiting('D', { importBatchId: '', ticker: '<b>' })
        openPage([waiting('A'), waiting('B', { importBatchId: 'AI-SCREENSHOT-1' }), many, manual])
        const sources = ['A', 'B', 'C', 'D'].map(id => card(id).querySelector('.import-merge-card__source')!.textContent)
        expect(sources).toEqual(['Robinhood CSV', 'AI Screenshot', 'OFX', 'Broker Import'])
        expect(card('A').textContent).toContain('STO 1 PUT $50 2027-02-19')
        expect(card('C').textContent).toContain('+1 more')
        expect(card('D').querySelector('b')).toBeNull()
        expect([text('import-merge-count'), text('import-merge-hint')]).toEqual(['4', '4 trades pending review. Approve, edit, merge, or discard each one.'])
    })

    it('approves, edits and discards one trade', () => {
        const app = openPage([waiting('A'), waiting('B'), waiting('C')])
        app.importSummary = { reviewTradeIds: ['A', 'B', 'C'], stats: {}, timestamp: new Date() }
        press('A', 'edit')
        expect(app.editTrade).toHaveBeenCalledWith('A')
        press('A', 'approve')
        press('B', 'discard')
        expect(app.trades.map((trade: TestContext) => [trade.id, trade.importReview])).toEqual([['A', false], ['C', true]])
        expect(app.importSummary.reviewTradeIds).toEqual(['C'])
        expect(messages(app)).toEqual(['XYZ trade discarded from review queue.', 'Trade A approved and added to portfolio.'])
        app.approveImportReviewTrade('gone'); app.discardImportReviewTrade('gone')
        expect(app.notices).toEqual(['error: Trade not found.', 'error: Trade not found.'])
    })

    it('approves or discards the ticked trades', () => {
        const app = openPage([waiting('A'), waiting('B'), waiting('C')])
        app.importSummary = { reviewTradeIds: ['A', 'B', 'C'], stats: {}, timestamp: new Date() }
        expect($('import-approve-selected').disabled).toBe(true)
        tick('A'); tick('B'); tick('B', false)
        expect(['import-approve-selected', 'import-discard-selected', 'import-merge-btn'].map(text)).toEqual(['Approve 1', 'Discard 1', 'Merge Selected'])
        click('import-approve-selected')
        tick('B')
        app.importMergeSelection.add('gone')
        click('import-discard-selected')
        expect(ids(app)).toEqual(['A', 'C'])
        expect(app.importSummary.reviewTradeIds).toEqual(['C'])
        expect(app.notices).toEqual(['success: 1 trade approved.', 'info: 1 trade discarded (1 no longer in queue).'])
        app.approveSelectedImportTrades(); app.discardSelectedImportTrades()
        expect(app.notices.slice(2)).toEqual(['info: Select at least one trade to approve.', 'info: Select at least one trade to discard.'])
        app.importMergeSelection = new Set(['C', 'gone'])
        app.approveSelectedImportTrades()
        expect(app.trades[1].importReview).toBe(false)
    })

    it('merges ticked trades: the sale at 2.00 and the buy-back at 0.50 make 148', () => {
        const [open, close] = closedPut('X').legs
        const app = openPage([waiting('A', { legs: [open], notes: 'first' }), waiting('B', { legs: [close], exitReason: 'target' })])
        app.importSummary = { reviewTradeIds: ['A', 'B'], stats: {}, timestamp: new Date() }
        app.mergeSelectedImportTrades()
        tick('A'); tick('B')
        expect(text('import-merge-btn')).toBe('Merge 2 Trades')
        click('import-merge-btn')
        expect(app.trades).toMatchObject([{ status: 'Closed', pl: 148, importReview: false, exitReason: 'target', strategy: 'Cash-Secured Put', importBatchId: 'RH-1', legs: [{ orderType: 'STO' }, { orderType: 'BTC' }] }])
        expect(app.trades[0].notes).toMatch(/^Import review merge\. Merged 2 trades on .*Source trades: A, B\.\n\nfirst$/)
        expect(app.importSummary).toMatchObject({ mergedTrades: 1, reviewTradeIds: [] })
        expect(app.notices).toEqual(['info: Select at least two review trades to merge.', 'success: Review trades merged into a single multi-leg trade.'])
        expect(text('import-summary')).toContain('1 Manual merges')
    })

    it('does not merge different tickers or trades that are gone', () => {
        const app = openPage([waiting('A'), waiting('B', { ticker: 'ABC' })])
        app.importMergeSelection = new Set(['A', 'B'])
        app.mergeSelectedImportTrades()
        app.importMergeSelection = new Set(['A', 'gone'])
        app.mergeSelectedImportTrades()
        expect(app.notices).toEqual(['error: Trades must share the same ticker before merging.', 'error: Unable to locate all selected trades. Refresh the list and try again.'])
        expect(ids(app)).toEqual(['A', 'B'])
        // Refreshing drops the trade that is gone from the selection.
        expect([...app.importMergeSelection]).toEqual(['A'])
    })

    it('points to trades of one ticker that could be merged', () => {
        const imported = (id: string, ticker = 'XYZ') => { const trade = soldPut(id, { ticker }); return { ...trade, legs: [{ ...trade.legs[0], importSource: 'OFX' }] } }
        const app = openPage([imported('A'), imported('B'), imported('C', 'ABC'), soldPut('D', { ticker: 'ABC' }), imported('E', '')])
        expect(app.countMergeableTickerGroups()).toBe(1)
        expect(text('import-merge-hint')).toBe('1 ticker group with multiple trades that could be combined.')
        app.trades.push(app.enrichTradeData({ ...imported('F'), importReview: true }))
        app.refreshImportMergeList()
        expect(text('import-merge-hint')).toBe('1 trade pending review · 1 ticker group can be merged.')
        expect(document.querySelector('.import-merge-card__source')!.textContent).toBe('OFX')
        click('import-merge-hint-btn')
        expect(app.showView).toHaveBeenCalledWith('trades-list')
        expect(app.tradesMergePanelOpen).toBe(true)
    })

    it('works after a reload, when the import itself is forgotten', () => {
        const app = openPage(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(id => waiting(id)))
        app.approveImportReviewTrade('A')
        app.discardImportReviewTrade('B')
        tick('C'); tick('D')
        click('import-approve-selected')
        tick('E'); tick('F')
        click('import-discard-selected')
        tick('G'); tick('H')
        click('import-merge-btn')
        expect(app.importSummary).toBeNull()
        expect(ids(app)).toEqual(['A', 'C', 'D', expect.stringMatching(/^IMP-MERGED-/)])
        expect(app.notices).toEqual(['success: 2 trades approved.', 'info: 2 trades discarded.', 'success: Review trades merged into a single multi-leg trade.'])
    })

    it('shows a trade with nothing filled in, and can discard it', () => {
        const app = openPage([{ id: 'N', legs: [], importReview: true }, waiting('O', { strategy: 'Import Review', ticker: '', openedDate: '', legs: [{ id: 'O1', type: 'PUT', quantity: 1 }] })])
        expect(card('N').textContent!.replace(/\s+/g, ' ')).toContain('— Broker Import 0 legs —')
        expect(card('O').querySelector('.import-merge-card__strategy')).toBeNull()
        press('N', 'discard')
        expect(messages(app)).toEqual(['Trade N discarded from review queue.'])
        app.importMergeSelection = new Set(['O'])
        app.refreshImportMergeList()
        expect(card('O').className).toContain('is-selected')
        expect(card('O').querySelector('input')!.checked).toBe(true)
    })

    it('counts several groups that could be merged', () => {
        const imported = (id: string, ticker: string) => { const trade = soldPut(id, { ticker }); return { ...trade, legs: [{ ...trade.legs[0], importSource: 'OFX' }] } }
        const app = openPage([imported('A', 'XYZ'), imported('B', 'XYZ'), imported('C', 'ABC'), imported('D', 'ABC')])
        expect(text('import-merge-hint')).toBe('2 ticker groups with multiple trades that could be combined.')
        expect($('import-merge-hint-btn').title).toBe('Review 2 potential merge opportunities on the All Trades page.')
        app.trades.push(app.enrichTradeData(waiting('E')), app.enrichTradeData(waiting('F')))
        app.refreshImportMergeList()
        expect(text('import-merge-hint')).toBe('2 trades pending review · 2 ticker groups can be merged.')
    })

    it('says when nothing waits', () => {
        openPage()
        expect([text('import-merge-hint'), text('import-merge-list')]).toEqual(['No pending trades. All imports have been reviewed.', 'No trades pending review.'])
    })
})

describe('merging in the trades list', () => {
    function openPanel(trades: Record<string, unknown>[]) {
        const app = openPage(trades)
        app.setupTradesMergeControls()
        click('trades-merge-toggle')
        return app
    }
    const toggleGroup = (ticker: string) => document.querySelector<HTMLButtonElement>(`.trades-merge-group__toggle[data-ticker="${ticker}"]`)!.click()
    const three = () => [soldPut('T1'), closedPut('T2', { ticker: 'xyz' }), soldPut('T3', { ticker: 'ABC' }), soldPut('T4', { ticker: '' })]

    it('is closed at first', () => {
        const app = openPage(three())
        app.setupTradesMergeControls()
        expect([text('trades-merge-toggle'), $('trades-select-all').disabled, $('trades-merge-btn').disabled]).toEqual(['Merge Trades', true, true])
        app.handleSelectAllTrades(true)
        app.updateTradesMergeButtonState()
        expect([app.tradeMergeSelection.size, $('trades-merge-btn').title]).toEqual([0, 'Enable the merge panel to review trade combinations.'])
    })

    it('offers the trades of a ticker and merges them into one', () => {
        vi.stubGlobal('confirm', vi.fn(() => true))
        const app = openPanel(three())
        app.importSummary = { reviewTradeIds: [], stats: {}, timestamp: new Date() }
        expect(text('trades-merge-groups')).toBe('XYZ 2 trades • 3 legs Statuses: Open, Closed Selected: 0/2 Select 2 trades')
        toggleGroup('XYZ')
        expect(document.querySelector<HTMLInputElement>('.trade-merge-checkbox')!.checked).toBe(true)
        expect(text('trades-merge-summary')).toBe('2 trades selected Ticker: XYZ Total legs: 3 Status mix: Open, Closed')
        expect($('trades-select-all').indeterminate).toBe(true)
        click('trades-merge-btn')
        expect(vi.mocked(confirm).mock.calls[0][0]).toMatch(/^Merge 2 trades for XYZ\?\nTotal legs: 3\nStatus mix: Open, Closed\nEntry range: Nov 2, 2026 - Nov 2, 2026\nOpen contracts \(net\): 1\n/)
        const merged = app.trades.at(-1)
        expect(ids(app)).toEqual(['T3', 'T4', merged.id])
        expect(merged).toMatchObject({ ticker: 'XYZ', legsCount: 3, openContracts: 1, notes: expect.stringMatching(/^Manual merge\. Merged 2 trades/) })
        expect(merged.legs.map((leg: { id: string }) => leg.id)).toEqual([1, 2, 3].map(n => `${merged.id}-L${n}`))
        expect(app.importSummary.mergedTrades).toBe(1)
    })

    it('changes nothing when the user says no', () => {
        vi.stubGlobal('confirm', () => false)
        const app = openPanel(three())
        toggleGroup('XYZ')
        click('trades-merge-btn')
        expect(ids(app)).toEqual(['T1', 'T2', 'T3', 'T4'])
    })

    it('selects and clears a group, or everything', () => {
        const app = openPanel(three())
        app.tradeMergeSelection.add('T1')
        app.refreshTradesMergePanelContents()
        expect(text('trades-merge-groups')).toContain('Select remaining (1)')
        expect(text('trades-merge-btn')).toBe('Merge Selected Trades')
        toggleGroup('XYZ')
        expect(text('trades-merge-groups')).toContain('Clear XYZ selection')
        toggleGroup('XYZ')
        expect(app.tradeMergeSelection.size).toBe(0)
        const all = $('trades-select-all')
        all.checked = true
        all.dispatchEvent(new Event('change'))
        expect([app.tradeMergeSelection.size, all.checked, text('trades-merge-summary')]).toEqual([4, true, expect.stringContaining('Different tickers selected - merge disabled')])
        expect($('trades-merge-btn').title).toBe('Select trades that share the same ticker.')
        all.checked = false
        all.dispatchEvent(new Event('change'))
        expect(app.tradeMergeSelection.size).toBe(0)
    })

    it('refuses what cannot be merged', () => {
        const app = openPanel(three())
        app.mergeSelectedTradesFromList()
        app.tradeMergeSelection = new Set(['T1', 'gone'])
        app.mergeSelectedTradesFromList()
        expect([...app.tradeMergeSelection]).toEqual(['T1'])
        app.tradeMergeSelection = new Set(['T1', 'T3'])
        app.mergeSelectedTradesFromList()
        expect(app.notices).toEqual(['info: Select at least two trades to merge.', 'error: Unable to locate all selected trades. Refresh the table and try again.', 'error: Trades must share the same ticker before merging.'])
        app.tradeMergeSelection = new Set(['gone'])
        app.renderTradeMergeSelectionSummary()
        expect([app.tradeMergeSelection.size, text('trades-merge-summary')]).toEqual([0, 'Select two or more trades with the same ticker to enable merging.'])
    })

    it('forgets selected trades that were deleted', () => {
        const app = openPanel(three())
        app.pruneTradeMergeSelection()
        app.tradeMergeSelection = new Set(['T1', 'T2', 'gone'])
        app.pruneTradeMergeSelection()
        expect(text('trades-merge-btn')).toBe('Merge 2 Trades')
        app.pruneTradeMergeSelection()
        expect([...app.tradeMergeSelection]).toEqual(['T1', 'T2'])
    })

    it('says when a merge has nothing to work with', () => {
        vi.stubGlobal('confirm', () => true)
        const app = openPanel([soldPut('T1'), soldPut('T2', { legs: [] })])
        app.tradeMergeSelection = new Set(['T1', 'T2'])
        app.mergeSelectedTradesFromList()
        expect(app.notices).toEqual(['error: At least two trades with legs are required to merge.'])
        app.currentFilteredTrades = [app.trades[0]]
        app.renderTradeMergeGroups()
        expect(text('trades-merge-groups')).toBe('Need at least two trades sharing a ticker to merge.')
        click('trades-merge-toggle')
        expect(text('trades-merge-groups')).toBe('Enable the merge panel to review grouped trades.')
    })
})

it('a merged trade keeps what the user chose: their trade comes first, not the imported one', () => {
    const app = createApp()
    app.stats([soldPut('I', { importBatchId: 'OFX-9', strategy: 'Import Review', exitReason: 'a' }), closedPut('M', { strategy: 'Wheel', exitReason: 'b', underlyingType: 'ETF' })])
    const merged = app.createMergedTradeFromTrades(app.trades)
    expect(merged).toMatchObject({ strategy: 'Wheel', underlyingType: 'ETF', exitReason: 'b (+1 more)', importBatchId: 'OFX-9', legs: [{ orderType: 'STO' }, { orderType: 'BTC' }, { orderType: 'STO' }] })
    expect(app.createMergedTradeFromTrades(app.trades, { strategyOverride: 'Mine', exitReasonOverride: 'done', batchId: 'B', notePrefix: 'Note..' })).toMatchObject({ strategy: 'Mine', exitReason: 'done', importBatchId: 'B', notes: expect.stringMatching(/^Note\. Merged/) })
    expect(app.resolveMergedExitReason([])).toBe('')
    app.stats([soldPut('A', { ticker: '', strategy: '' }), soldPut('B', { ticker: '', strategy: '' })])
    expect(app.createMergedTradeFromTrades(app.trades)).toMatchObject({ ticker: 'UNKNOWN', strategy: 'Imported Multi-Leg' })
})

describe('the import log', () => {
    it('keeps the last twelve messages, newest first, as text', () => {
        const app = openPage()
        app.renderImportLog()
        expect(text('import-log')).toBe('No imports recorded yet.')
        app.appendImportLog({ message: '' })
        for (let i = 1; i <= 13; i += 1) app.appendImportLog({ message: `m${i} <b>`, type: ['error', 'success', 'info'][i % 3] })
        expect(messages(app)).toHaveLength(12)
        expect(text('import-log')).toMatch(/^Success · .*m13 <b>Error · .*m12 <b>Info · /)
        expect($('import-log').querySelector('b')).toBeNull()
    })

    it('counts the review trades of this import and of all', () => {
        const app = createApp()
        app.stats([soldPut('A', { importReview: true, importBatchId: 'B1' }), soldPut('B', { importReview: true, importBatchId: 'B2' })])
        app.renderImportSummary()
        expect(text('import-summary')).toMatch(/^Import a broker file/)
        app.updateImportSummary({ batchId: 'B1', fileName: '<b>', timestamp: 'never', stats: { totalTransactions: 1234, tradesCreated: 1, reviewTradesCreated: 1, legsAddedToNewTrades: 2, legsAddedToUpdates: 3 } })
        app.renderImportSummary()
        expect(text('import-summary')).toBe('<b> — 1,234 Transactions processed 2 Trades created 0 Trades updated 1 Review trades (this import) 5 Legs imported 0 Duplicate legs skipped 2 Review trades (all)')
    })
})

it('works on pages without the import elements', () => {
    document.body.innerHTML = ''
    const app = openPage([soldPut('A', { importReview: true })])
    app.setupImportControls()
    app.setupTradesMergeControls()
    app.toggleTradesMergePanel()
    app.syncTradeSelectionCheckboxes()
    app.appendImportLog({ message: 'x' })
    expect(app.importControlsInitialized).toBe(true)
})
