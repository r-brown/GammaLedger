// @vitest-environment jsdom
// Saving the database to a file and opening it again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DATABASE, closedPut, createApp, soldPut } from './helpers/app'
import type { TestContext } from './helpers/context'

let downloads: { name: string; blob: Blob }[]

beforeEach(() => {
    downloads = []
    let last: Blob
    vi.stubGlobal('confirm', () => true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    URL.createObjectURL = (blob: Blob) => { last = blob; return 'blob:x' }
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push({ name: this.download, blob: last }) })
})
afterEach(() => {
    vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); document.body.innerHTML = ''
    delete (window as unknown as TestContext).showSaveFilePicker
    delete (window as unknown as TestContext).showOpenFilePicker
})

const textOf = (blob: Blob) => new Promise<string>(resolve => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
})

/** A file on a made-up disk, as the browser's file pickers hand it out. */
function diskFile(name = 'mine.json', text = '') {
    const file = { name, text, lastModified: 1, writes: 0,
        getFile: async () => ({ lastModified: file.lastModified, text: async () => file.text }),
        createWritable: async () => ({ write: async (data: string) => { file.text = data }, close: async () => { file.writes += 1; file.lastModified += 1 } }) }
    return file
}

function appWith(trades: Record<string, unknown>[], picker?: { save?: unknown; open?: unknown }) {
    const app = createApp()
    app.stats(trades)
    app.hasUnsavedChanges = true
    app.supportsFileSystemAccess = Boolean(picker)
    if (picker?.save) (window as unknown as TestContext).showSaveFilePicker = picker.save
    if (picker?.open) (window as unknown as TestContext).showOpenFilePicker = picker.open
    return app
}
const abort = () => Promise.reject(new DOMException('cancelled', 'AbortError'))

describe('Save Database', () => {
    it('asks once for a file, then keeps writing to it', async () => {
        const file = diskFile()
        const save = vi.fn(async () => file)
        const app = appWith([closedPut()], { save })
        await app.saveDatabase()
        await app.saveDatabase()
        expect(save).toHaveBeenCalledOnce()
        expect(file.writes).toBe(2)
        expect(JSON.parse(file.text).trades).toMatchObject([{ id: 'T2' }])
        expect(app).toMatchObject({ hasUnsavedChanges: false, currentFileName: 'mine.json' })
        expect(app.notices).toEqual(Array(2).fill('success: Database saved successfully!'))
    })

    it('does not overwrite a file that another device has changed', async () => {
        const file = diskFile()
        const app = appWith([soldPut()], { save: async () => file })
        await app.saveDatabase()
        file.text = 'newer'; file.lastModified = 99; app.hasUnsavedChanges = true
        await app.saveDatabase()
        expect(file.text).toBe('newer')
        expect(app.hasUnsavedChanges).toBe(true)
        expect(app.notices[1]).toMatch(/^error: "mine.json" has changed on disk/)
        expect(downloads).toEqual([])
    })

    it('changes nothing when the user cancels', async () => {
        const app = appWith([soldPut()], { save: abort })
        await app.saveDatabase()
        expect(app).toMatchObject({ hasUnsavedChanges: true, notices: [] })
        expect(app.hideLoadingIndicator).toHaveBeenCalled()
    })

    it('downloads the file when writing to it fails', async () => {
        const app = appWith([soldPut()], { save: async () => { throw new Error('disk') } })
        await app.saveDatabase()
        expect(downloads.map(({ name }) => name)).toEqual(['gammaledger.json'])
        expect(app).toMatchObject({ hasUnsavedChanges: false, notices: ['success: Database saved as download!'] })
    })

    it('says so when nothing works, and keeps the changes marked as unsaved', async () => {
        const app = appWith([soldPut()])
        URL.createObjectURL = () => { throw new Error('no') }
        await app.saveDatabase()
        expect(app).toMatchObject({ hasUnsavedChanges: true, notices: ['error: Failed to save database'] })
    })

    it('downloads in browsers without file access; the file opens again', async () => {
        const app = appWith([closedPut()])
        await app.saveDatabase()
        const text = await textOf(downloads[0].blob)
        const next = appWith([], { open: async () => [diskFile('copy.json', text)] })
        await next.loadDatabase()
        expect(next.trades).toMatchObject([{ id: 'T2', status: 'Closed', pl: 148 }])
    })

    it('needs the browser feature it uses', async () => {
        const app = createApp()
        await expect(app.saveWithFileSystemAPI({})).rejects.toThrow('unavailable')
        await expect(app.loadWithFileSystemAPI()).rejects.toThrow('unavailable')
    })
})

describe('Load Database', () => {
    const json = (data: unknown) => JSON.stringify(data)

    it('replaces the data, clears the last import and saves a browser copy', async () => {
        const app = appWith([soldPut()], { open: async () => [diskFile('other.json', json({ trades: [closedPut('N', { tradeReasoning: 'why' })], watchlist: [{ ticker: 'abc' }] }))] })
        app.importMergeSelection.add('T1'); app.importSummary = {}; app.currentView = 'trades-list'
        await app.loadDatabase()
        expect(app.trades).toMatchObject([{ id: 'N', notes: 'why', pl: 148 }])
        expect(app).toMatchObject({ currentFileName: 'other.json', currentFileLastModified: 1, hasUnsavedChanges: false, importSummary: null, notices: ['success: Loaded 1 trades successfully!'] })
        expect(app.watchlist[0].ticker).toBe('ABC')
        expect(app.importMergeSelection.size).toBe(0)
        expect(app.updateTradesList).toHaveBeenCalled()
        expect(JSON.parse(localStorage.getItem(DATABASE)!).trades).toHaveLength(1)
    })

    it.each([
        ['no JSON', 'hello', /"bad.json" does not appear to be a valid/],
        ['no trades', '{}', /Invalid database import/],
        ['an impossible leg', '[{"legs":[{"type":"WARRANT"}]}]', /Invalid database import/]
    ])('keeps the open data when the file holds %s', async (_, text, message) => {
        const app = appWith([soldPut()], { open: async () => [diskFile('bad.json', text)] })
        await app.loadDatabase()
        expect(app.trades).toMatchObject([{ id: 'T1' }])
        expect(app.currentFileHandle).toBeNull()
        expect(app.hasUnsavedChanges).toBe(true)
        expect(app.notices).toEqual([expect.stringMatching(message)])
    })

    it('changes nothing when the user cancels', async () => {
        const app = appWith([soldPut()], { open: abort })
        await app.loadDatabase()
        expect(app).toMatchObject({ trades: [{ id: 'T1' }], notices: [] })
    })

    it.each([[true, 'N'], [false, 'T1']])('asks before replacing unsaved changes (answer: %s)', async (answer, id) => {
        const confirm = vi.fn((_: string) => answer)
        vi.stubGlobal('confirm', confirm)
        const file = diskFile('other.json', json([closedPut('N')]))
        const app = appWith([soldPut()], { open: async () => [file] })
        await app.loadDatabase()
        expect(confirm).toHaveBeenCalledOnce()
        expect(confirm.mock.calls[0]![0]).toContain('"other.json"')
        expect(app.trades).toMatchObject([{ id }])
        expect(app.hasUnsavedChanges).toBe(!answer)
        expect(app.currentFileHandle).toBe(answer ? file : null)
    })

    it('does not ask when everything is saved', async () => {
        const confirm = vi.fn()
        vi.stubGlobal('confirm', confirm)
        const app = appWith([soldPut()], { open: async () => [diskFile('other.json', json([closedPut('N')]))] })
        app.hasUnsavedChanges = false
        await app.loadDatabase()
        expect(confirm).not.toHaveBeenCalled()
        expect(app.trades).toMatchObject([{ id: 'N' }])
    })

    it('explains a failure without a message', async () => {
        const app = appWith([], { open: async () => { throw {} } })
        await app.loadDatabase()
        expect(app.notices).toEqual(['error: Failed to open file. Please try again.'])
    })

    it('says when ids were repaired, so the user saves the file', () => {
        const app = createApp()
        app.processLoadedData([soldPut('A'), soldPut('A')])
        expect(app).toMatchObject({ hasUnsavedChanges: true, currentFileName: 'Unsaved Database', notices: [expect.stringMatching(/^warning: 1 duplicate trade ID repaired/)] })
    })

    describe('in browsers without file access', () => {
        async function choose(content: string | null) {
            document.body.innerHTML = '<input type="file" id="file-input">'
            const input = document.getElementById('file-input') as HTMLInputElement
            vi.spyOn(input, 'click').mockImplementation(() => {})
            const app = appWith([soldPut()])
            await app.loadDatabase()
            Object.defineProperty(input, 'files', { value: content === null ? [] : [new File([content], 'old.json')] })
            input.onchange!({ target: input } as unknown as Event)
            if (content !== null) await vi.waitFor(() => expect(app.notices).toHaveLength(1))
            return app
        }

        it('opens the chosen file', async () => {
            const app = await choose(json([closedPut()]))
            expect(app).toMatchObject({ trades: [{ id: 'T2' }], currentFileName: 'old.json', notices: ['success: Loaded 1 trades successfully!'] })
        })

        it('keeps unsaved changes when the user does not want to replace them', async () => {
            vi.stubGlobal('confirm', () => false)
            document.body.innerHTML = '<input type="file" id="file-input">'
            const input = document.getElementById('file-input') as HTMLInputElement
            vi.spyOn(input, 'click').mockImplementation(() => {})
            const app = appWith([soldPut()])
            await app.loadDatabase()
            const read = vi.spyOn(FileReader.prototype, 'readAsText')
            Object.defineProperty(input, 'files', { value: [new File([json([closedPut()])], 'old.json')] })
            input.onchange!({ target: input } as unknown as Event)
            await new Promise(resolve => (read.mock.contexts[0] as FileReader).addEventListener('loadend', resolve))
            expect(app).toMatchObject({ trades: [{ id: 'T1' }], hasUnsavedChanges: true, notices: [] })
        })

        it.each([['hello', /is not a valid GammaLedger database\.$/], ['{}', /database\. Invalid database import/]])('keeps the open data when the file holds %s', async (text, message) => {
            const app = await choose(text)
            expect(app.trades).toMatchObject([{ id: 'T1' }])
            expect(app.notices).toEqual([expect.stringMatching(message)])
        })

        it('changes nothing without a choice, or without the page element', async () => {
            expect((await choose(null)).trades).toMatchObject([{ id: 'T1' }])
            document.body.innerHTML = ''
            const app = appWith([soldPut()])
            await app.loadDatabase()
            expect(app.notices).toEqual([])
        })
    })
})

describe('New Database', () => {
    it('empties everything', () => {
        const app = appWith([soldPut()])
        app.hasUnsavedChanges = false
        app.watchlist = [{ ticker: 'ABC' }]; app.currentFileHandle = {}
        app.newDatabase()
        expect(app).toMatchObject({ trades: [], watchlist: [], currentFileHandle: null, currentFileName: 'Unsaved Database' })
        expect(JSON.parse(localStorage.getItem(DATABASE)!).trades).toEqual([])
    })

    it.each([[true, 0], [false, 1]])('asks before dropping unsaved changes (answer: %s)', (answer, left) => {
        vi.stubGlobal('confirm', () => answer)
        const app = appWith([soldPut()])
        app.newDatabase()
        expect(app.trades).toHaveLength(left)
    })
})

describe('CSV export', () => {
    async function exported(trades: Record<string, unknown>[]) {
        const app = createApp()
        app.stats(trades)
        app.exportToCSV()
        const [header, ...rows] = (await textOf(downloads[0].blob)).split('\n').map(line => app.parseCsvRow(line))
        return rows.map((row: string[]) => Object.fromEntries(header.map((name: string, i: number) => [name, row[i]])))
    }

    it('writes the values of a closed trade: 148 on about 4,800 at risk is 3.08%', async () => {
        const [row] = await exported([closedPut('T2', { notes: 'said "wait", twice', exitReason: 'target' })])
        expect(row).toMatchObject({
            Ticker: 'XYZ', Strategy: 'Cash-Secured Put', Strike: '$50.00', Qty: '1', 'Entry Date': '2026-11-02', 'Exit Date': '2026-11-10',
            'P&L': '$148.00', 'ROI %': '3.08%', Status: 'Closed', Fees: '$2.00', Notes: 'said "wait", twice', 'Exit Reason': 'target'
        })
    })

    it.each(['=HYPERLINK("http://example.com")', '+1+1', '-1+cmd', '@SUM(A1)', '\t=1+1', '\r=1+1'])('writes %j as text, so that a spreadsheet does not run it', async (text) => {
        const [row] = await exported([closedPut('T2', { ticker: '=A1', notes: text, exitReason: text })])
        expect(row).toMatchObject({ Ticker: "'=A1", Notes: `'${text}`, 'Exit Reason': `'${text}` })
    })

    it('leaves a loss a number: 200 - 500 - 2 fees = -302', async () => {
        const trade = closedPut()
        trade.legs[1]!.premium = 5
        const [row] = await exported([trade])
        expect(row['P&L']).toMatch(/^-\$302\.00$/)
        expect(row['ROI %']).toMatch(/^-[\d.]+%$/)
    })

    it('leaves a value empty when the app does not know it', async () => {
        const app = createApp()
        app.trades = [{ id: 'X', roi: null, weeklyROI: undefined, monthlyROI: 'n/a', annualizedROI: Infinity, maxRisk: null, pl: null, legs: [] }]
        app.exportToCSV()
        const [header, row] = (await textOf(downloads[0].blob)).split('\n').map(line => app.parseCsvRow(line))
        const value = (name: string) => row[header.indexOf(name)]
        expect(['ROI %', 'Weekly ROI %', 'Monthly ROI %', 'Annual ROI %', 'Max Risk', 'P&L', 'Ticker'].map(value)).toEqual(['', '', '', 'Infinite', '', '', ''])
    })
})
