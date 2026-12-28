import { describe, expect, it } from 'vitest'
import { parsePastedDividends } from '../../src/trades/dividend-paste'

const TODAY = '2026-12-22'
const read = (text: string, ticker = '') => parsePastedDividends(text, { today: TODAY, ticker })
const found = (text: string, ticker = '') => read(text, ticker).dividends.map(({ ticker: symbol, date, amount }) => [symbol, date, amount])

describe('broker lines', () => {
    it.each([
        ['Robinhood CSV', '"12/1/2026","12/1/2026","12/1/2026","XYZ","Cash Div: R/D 2026-11-14 P/D 2026-12-01 - 100 shares at 0.24","CDIV","","","$24.00"', ['XYZ', '2026-12-01', 24]],
        ['Robinhood text without a total', 'XYZ Cash Div: R/D 2026-11-14 P/D 2026-12-01 - 100 shares at 0.24', ['XYZ', '2026-12-01', 24]],
        ['IBKR statement', 'Dividends,Data,USD,2026-12-01,XYZ(US0378331005) Cash Dividend USD 0.24 per Share (Ordinary Dividend),24', ['XYZ', '2026-12-01', 24]],
        ['IBKR tax', 'Withholding Tax,Data,USD,2026-12-01,XYZ(US0378331005) Cash Dividend USD 0.24 per Share - US Tax,-3.6,', ['XYZ', '2026-12-01', -3.6]],
        ['Schwab CSV', '"12/01/2026 as of 11/30/2026","Qualified Dividend","XYZ","XYZ CORP","","","","$1,024.50"', ['XYZ', '2026-12-01', 1024.5]],
        ['Fidelity text', '12/01/2026 DIVIDEND RECEIVED XYZ CORP COM (XYZ) (Cash) $24.00', ['XYZ', '2026-12-01', 24]],
        ['tabs', 'XYZ\t2026-12-01\t24.00', ['XYZ', '2026-12-01', 24]],
        ['short text', 'XYZ 12/01/26 24', ['XYZ', '2026-12-01', 24]],
        ['no ticker', 'Dec 1, 2026 +$24.00', ['', '2026-12-01', 24]],
        ['day first with a month name', '1 Dec 2026 (24.00)', ['', '2026-12-01', -24]],
        ['minus before the dollar sign', '2026-12-01 -$24.00', ['', '2026-12-01', -24]],
        ['decimal comma', 'XYZ 2026-12-01 24,50', ['XYZ', '2026-12-01', 24.5]],
    ])('%s', (_name, line, expected) => expect(found(line)).toEqual([expected]))

    it('reads details that are spread over several lines', () => {
        expect(found('Dividend from XYZ\nDec 1, 2026\nAmount per share\n$0.24\nTotal amount\n$24.00\n\nDividend from XYZ\nSep 1, 2026\n$22.00'))
            .toEqual([['XYZ', '2026-12-01', 24], ['XYZ', '2026-09-01', 22]])
    })
    it('names withheld tax', () => {
        expect(read('Withholding Tax,Data,USD,2026-12-01,XYZ(US0378331005) Cash Dividend USD 0.24 per Share - US Tax,-3.6').dividends[0].note).toBe('Withholding tax')
    })
})

describe('what is left out, and said so', () => {
    it('other tickers', () => {
        const { dividends, warnings } = read('XYZ 2026-12-01 24.00\nABC 2026-12-01 9.00', 'XYZ')
        expect(dividends).toHaveLength(1)
        expect(warnings.join()).toContain('ABC')
    })
    it('the shares bought by a reinvestment, and trades', () => {
        const { dividends, warnings } = read('12/01/2026 Reinvest Dividend XYZ $24.00\n12/01/2026 Reinvest Shares XYZ 0.48 $50.00 -$24.00\n12/01/2026 BUY XYZ 10 $500.00')
        expect(dividends.map(entry => entry.amount)).toEqual([24])
        expect(warnings.join()).toContain('2 lines')
    })
    it('dates in the future', () => {
        const { dividends, warnings } = read('XYZ 2027-01-04 24.00')
        expect(dividends).toEqual([])
        expect(warnings.join()).toContain('future')
    })
    it('headings and totals', () => {
        const { dividends, warnings } = read('Date,Symbol,Amount\n2026-12-01,XYZ,24.00\nTotal,,24.00')
        expect(dividends).toHaveLength(1)
        expect(warnings.join()).toContain('2 lines')
    })
    it('dates that do not exist', () => expect(found('XYZ 02/30/2026 24.00')).toEqual([]))
    it('nothing', () => {
        expect(read('  ').warnings).toHaveLength(1)
        expect(read('hello').dividends).toEqual([])
    })
    it('says which amount it took when a line has several', () => {
        const { dividends, warnings } = read('12/01/2026,DIVIDEND RECEIVED,XYZ,24.00,5230.11')
        expect(dividends).toHaveLength(1)
        expect(warnings.join()).toContain('several amounts')
    })
})
