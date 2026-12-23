// @vitest-environment jsdom
// CSV files of other brokers: the user says which column is what.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './helpers/app'

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn()
    HTMLDialogElement.prototype.close = vi.fn()
})
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; localStorage.clear() })

const dialog = () => document.getElementById('csv-mapper-dialog')
const field = (label: string) => [...dialog()!.querySelectorAll<HTMLLabelElement>('.csv-mapper__field')].find(el => el.querySelector('span')!.textContent!.startsWith(label))!.querySelector('select')!
const chosen = (label: string) => field(label).selectedOptions[0].textContent
const press = (label: string) => [...dialog()!.querySelectorAll('button')].find(button => button.textContent === label)!.click()
const pick = (label: string, text: string) => {
    const select = field(label)
    select.value = [...select.options].find(option => option.textContent === text)!.value
    select.dispatchEvent(new Event('change'))
}
function open(...lines: string[]) {
    const app = createApp()
    app.openCsvColumnMapper(lines.join('\n'), { fileName: 'other.csv' })
    return app
}

const HEADER = 'Trade Date,Expiration Date,Strike Price,Type,Side,Ticker,Qty,Price,Commission,Net Amount'

describe('the first guess', () => {
    it('finds each column, whatever their order', () => {
        open('Expiration Date,Trade Date,Strike Price,Type,Side,Ticker,Qty,Price,Commission,Net Amount', '2027-02-19,2026-11-02,50,Put,Sell to Open,XYZ,1,2.00,1.00,199.00')
        expect(['Trade date', 'Action', 'Symbol', 'Quantity', 'Price', 'Amount', 'Fees', 'Strike', 'Expiration'].map(chosen)).toEqual(['Trade Date', 'Side', 'Ticker', 'Qty', 'Price', 'Net Amount', 'Commission', 'Strike Price', 'Expiration Date'])
    })

    it('finds the option type by what the column holds', () => {
        open(HEADER, '2026-11-02,2027-02-19,50,Put,Sell to Open,XYZ,1,2.00,,', '2026-11-02,,,,Buy to Open,ABC,10,20,,', '2026-11-02,2027-02-19,50,c,Sell to Open,XYZ,1,2.00,,')
        expect(chosen('Option type')).toBe('Type')
    })

    it.each([['Limit', 'Market'], ['', '']])('does not take another column for the option type (%j, %j)', (one, two) => {
        open(HEADER, `2026-11-02,,,${one},Buy,XYZ,1,2.00,,`, `2026-11-02,,,${two},Buy,XYZ,1,2.00,,`)
        expect(chosen('Option type')).toBe('— not present —')
    })

    it('knows the usual words for orders and leaves the others to the user', () => {
        const words = ['Sold to Open', 'BTO', 'Bought to close', 'STC', 'Buy', 'SOLD', 'Dividend']
        open('Date,Action,Symbol,Quantity,Price', ...words.map(word => `2026-11-02,${word},XYZ,1,1`))
        expect(words.map(word => field(word).value)).toEqual(['STO', 'BTO', 'BTC', 'STC', 'BTO', 'STC', ''])
    })

    it('shows the first rows as text, never as HTML', () => {
        open('Date,<img src=x>', '2026-11-02,<b>x</b>', 'short')
        expect(dialog()!.querySelector('table')!.textContent).toBe('Date<img src=x>2026-11-02<b>x</b>short')
        expect(dialog()!.querySelector('img, b')).toBeNull()
    })
})

describe('importing', () => {
    it('makes trades of the rows: sold at 2.00, bought back at 0.50, 2 x 1.00 fees = 148', () => {
        const app = open(HEADER,
            '2026-11-02,2027-02-19,50,Put,Sell to Open,XYZ,1,2.00,1.00,199.00',
            '2026-11-10,2027-02-19,50,Put,Buy to Close,XYZ,1,0.50,1.00,-51.00',
            '2026-11-10,,,,Buy to Open,abc,10,20.00,,-200.00')
        pick('Option type', 'Type')
        press('Import')
        expect(app.trades).toMatchObject([
            { ticker: 'XYZ', status: 'Closed', pl: 148, legs: [{ type: 'PUT', strike: 50, expirationDate: '2027-02-19', importSource: 'CSV' }, { orderType: 'BTC' }] },
            { ticker: 'ABC', legs: [{ type: 'STOCK', quantity: 10, premium: 20 }] }
        ])
        expect(app.notices).toEqual(['success: CSV import complete: 2 new trades.'])
        expect(dialog()).toBeNull()
    })

    it('leaves out rows it cannot understand, and says how many', () => {
        const app = open(HEADER,
            '2026-11-02,2027-02-19,50,Put,Sell to Open,XYZ,1,2.00,,',
            '2026-11-02,,50,Put,Sell to Open,XYZ,1,2.00,,',
            '25/11/2026,2027-02-19,50,Put,Sell to Open,XYZ,1,2.00,,',
            '2026-11-02,2027-02-19,50,Put,Sell to Open,XYZ,0,2.00,,')
        pick('Option type', 'Type')
        press('Import')
        expect(app.trades).toHaveLength(1)
        expect(app.importLog.map((entry: { message: string }) => entry.message)).toContain('CSV import: 3 rows were left out because the date, ticker, quantity or option contract is missing or unreadable.')
    })

    it('does not make shares of a row with a strike and an expiration', () => {
        const app = open(HEADER, '2026-11-02,2027-02-19,50,Put,Sell to Open,XYZ,1,2.00,,')
        pick('Option type', '— not present —')
        press('Import')
        expect(app.trades).toEqual([])
        expect(app.notices).toEqual(['error: No importable rows after mapping — check the Action values and the columns for date, quantity, option type, strike and expiration.'])
    })

    it('reads values of several lines', () => {
        const app = open('Date,Note,Action,Symbol,Quantity,Price', '2026-11-02,"one\ntwo",Buy to Open,XYZ,5,20')
        press('Import')
        expect(app.trades).toMatchObject([{ ticker: 'XYZ', legs: [{ quantity: 5, premium: 20 }] }])
    })

    it('asks for the required columns first', () => {
        const app = open('A,B', '1,2')
        press('Import')
        expect(app.notices).toEqual(['error: Map the required columns first: Trade date, Action / order type, Symbol / ticker, Quantity, Price / premium.'])
        expect(dialog()).not.toBeNull()
    })

    it('says when no row is an order', () => {
        const app = open('Date,Action,Symbol,Quantity,Price', '2026-11-02,Dividend,XYZ,1,1')
        press('Import')
        expect(app.notices).toEqual([expect.stringMatching(/^error: No importable rows/)])
        pick('Action', '— not present —')
        expect(dialog()!.textContent).not.toContain('Action values')
    })

    it('can be cancelled, and opens only once', () => {
        const app = open('Date,Action', '1,2')
        app.openCsvColumnMapper('Date,Action\n1,2')
        expect(document.querySelectorAll('dialog')).toHaveLength(1)
        expect(dialog()!.textContent).toContain('unknown format')
        press('Cancel')
        expect(dialog()).toBeNull()
        expect(app.trades).toEqual([])
    })

    it.each(['', 'Date,Action', undefined])('says when a file has no rows (%j)', (raw) => {
        const app = createApp()
        app.openCsvColumnMapper(raw)
        expect(app.notices).toEqual(['error: CSV file has no data rows to map.'])
    })
})
