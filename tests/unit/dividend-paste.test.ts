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

describe('amounts', () => {
    it.each([
        ['a date and a whole amount', '2026-12-01,24', 24],
        ['a date and cents', '2026-12-01,24.00', 24],
        ['a US date and three digits', '12/01/2026,120', 120],
        ['thousands after a comma', '2026-12-01,$1,024.50', 1024.5],
        ['a payment and a balance', '12/01/2026 XYZ DIVIDEND $1,024.50 $5,230.11', 1024.5],
        ['a payment and a balance without dollar signs', 'XYZ 12/01/2026 1,024.50 15,230.11', 1024.5],
        ['shares, rate and total', 'XYZ 2026-12-01 100 shares 0.24 24.00', 24],
        ['a minus at the end', 'XYZ 2026-12-01 3.60-', -3.6],
        ['a minus apart in its own cell', 'XYZ\t2026-12-01\t- 3.60', -3.6],
        ['a minus before a dollar sign and a space', 'XYZ 2026-12-01 -$ 3.60', -3.6],
        ['a minus apart after a tax', 'XYZ 2026-12-01 NRA tax - 3.60', -3.6],
        ['a dash between details and total', 'XYZ Cash Div: P/D 2026-12-01 - 100 shares at 0.24 $24.00', 24],
        ['a rate in another currency', 'Dividends,Data,USD,2026-12-01,XYZ(US0378331005) Cash Dividend EUR 0.24 per Share,26.1', 26.1]
    ])('%s', (_name, line, amount) => expect(read(line, 'XYZ').dividends.map(entry => entry.amount)).toEqual([amount]))

    it('asks to check a dash that may be a minus', () => {
        const { dividends, warnings } = read('XYZ 2026-12-01 - 24.00')
        expect(dividends[0].amount).toBe(24)
        expect(warnings.join()).toContain('dash')
    })
    it.each(['Dividends,Data,JPY,2026-12-01,XYZ(JP0378331005) Cash Dividend JPY 24 per Share (Ordinary Dividend),2400',
        'XYZ 2026-12-01 EUR 24.00', 'XYZ 2026-12-01 €24.00', 'XYZ 2026-12-01 C$24.00'])('leaves out another currency: %s', line => {
        const { dividends, warnings } = read(line, 'XYZ')
        expect(dividends).toEqual([])
        expect(warnings.join()).toContain('currency')
    })
    it('does not take a ticker for a currency', () => expect(found('NOK 2026-12-01 24.00', 'NOK')).toEqual([['NOK', '2026-12-01', 24]]))
    it('asks to check a tax without a minus', () => {
        const { dividends, warnings } = read('Foreign tax withheld XYZ 12/01/2026 3.60', 'XYZ')
        expect(dividends[0].amount).toBe(3.6)
        expect(warnings.join()).toContain('tax')
    })
    it('asks to check an amount that looks like a rate per share', () => {
        expect(read('XYZ 2026-12-01 100 shares 0.24', 'XYZ').warnings.join()).toContain('Check')
        expect(read('XYZ 2026-12-01 100 shares 24.00', 'XYZ').warnings).toEqual([])
    })
    it('leaves out accruals', () => {
        const { dividends, warnings } = read('Change in Dividend Accruals,Data,Stocks,USD,XYZ,2026-11-20,2026-11-21,2026-12-10,100,3.6,0,0.24,24,20.4,Po', 'XYZ')
        expect(dividends).toEqual([])
        expect(warnings.join()).toContain('no dividend')
    })
})

describe('dates', () => {
    it.each([
        ['date and time in one', '2026-12-01T22:00:00+0100,Money Movement,Dividend,,XYZ,Equity,XYZ CORP,24.00,0,,0.00,0.00', 24],
        ['date and time with a semicolon', 'XYZ,20261201;202000,Dividends,24.00', 24],
        ['labels', 'XYZ Ex-date 11/14/2026 12/01/2026 $24.00', 24]
    ])('%s', (_name, line, amount) => expect(found(line, 'XYZ')).toEqual([['XYZ', '2026-12-01', amount]]))
    it('takes the latest of several without labels, and says so', () => {
        const { dividends, warnings } = read('XYZ\t11/14/2026\t12/01/2026\t$24.00')
        expect(dividends[0].date).toBe('2026-12-01')
        expect(warnings.join()).toContain('several dates')
    })
    it('does not book a payment to come on its ex-date', () => {
        expect(read('XYZ\t12/14/2026\t01/04/2027\t$24.00').dividends).toEqual([])
    })
})

describe('tickers', () => {
    it.each([['APPLE INC', 'AAPL'], ['COCA COLA CO', 'KO']])('does not take %s for a ticker', (name, ticker) => {
        const { dividends, warnings } = read(`12/01/2026 ${name} DIVIDEND 24.00`, ticker)
        expect(dividends).toEqual([{ ticker: '', date: '2026-12-01', amount: 24 }])
        expect(warnings.join()).toContain(`belong to ${ticker}`)
        expect(found(`12/01/2026 ${name} DIVIDEND 24.00`)).toEqual([['', '2026-12-01', 24]])
    })
    it.each(['BF.B', 'BF/B', 'BF B', 'BF-B'])('knows the share class %s', symbol => {
        expect(found(`${symbol} 2026-12-01 24.00`, 'BF.B')).toEqual([['BF.B', '2026-12-01', 24]])
    })
})

describe('payments over several lines', () => {
    it.each([
        ['a number above', 'Account 12345678\nXYZ\nDec 1, 2026\n$24.00', [['XYZ', '2026-12-01', 24]]],
        ['a balance above', 'Balance 5230.11\nXYZ 2026-12-01 dividend\n24.00', [['XYZ', '2026-12-01', 24]]],
        ['the name last', 'Dec 1, 2026\n$24.00\nXYZ Dividend\nNov 1, 2026\n$22.00\nABC Dividend', [['XYZ', '2026-12-01', 24]]],
        ['the date last', 'XYZ\n$24.00\nDec 1, 2026\nABC\n$9.00\nNov 1, 2026', [['XYZ', '2026-12-01', 24]]],
        ['the name first', 'XYZ\nDec 1, 2026\n$24.00\nABC\nNov 1, 2026\n$9.00', [['XYZ', '2026-12-01', 24]]],
        ['two dates', 'XYZ\nPay date\nDec 1, 2026\nEx-date\nNov 14, 2026\n$24.00', [['XYZ', '2026-12-01', 24]]]
    ])('%s', (_name, text, expected) => expect(found(text, 'XYZ')).toEqual(expected))

    it.each([
        ['a name', 'ABC\n\nDec 1, 2026\n$9.00', []],
        ['every line', 'XYZ\n\nDec 1, 2026\n\n$24.00\n\nABC\n\nNov 1, 2026\n\n$9.00', [['XYZ', '2026-12-01', 24]]],
        ['payments with the name last', 'Dec 1, 2026\n$24.00\nXYZ\n\nNov 1, 2026\n$9.00\nABC', [['XYZ', '2026-12-01', 24]]]
    ])('with empty lines around %s', (_name, text, expected) => expect(found(text, 'XYZ')).toEqual(expected))

    it('refuses lines that could belong to either payment', () => {
        const { dividends, warnings } = read('Recent\nDec 1, 2026\n$24.00\nXYZ\nNov 1, 2026\n$22.00\nABC', 'XYZ')
        expect(dividends).toEqual([])
        expect(warnings.join()).toContain('empty line')
    })
})

describe('nothing is booked wrongly without a warning', () => {
    it.each([
        ['a balance below', 'XYZ\n$24.00\nDec 1, 2026\nBalance 5230.11', [['XYZ', '2026-12-01', 24]]],
        ['an account below', 'XYZ\n$24.00\nDec 1, 2026\nAccount 1234', [['XYZ', '2026-12-01', 24]]],
        ['amounts above dates, with a status', 'XYZ\n$24.00\nDec 1, 2026\nCompleted\nXYZ\n$22.00\nNov 1, 2026\nCompleted',
            [['XYZ', '2026-12-01', 24], ['XYZ', '2026-11-01', 22]]],
        ['the amount of the last one missing', 'XYZ\nDec 1, 2026\n$24.00\nXYZ\nNov 1, 2026', []],
        ['a bullet', '- 2026-12-01 XYZ $24.00', [['XYZ', '2026-12-01', 24]]],
        ['a balance in the line', 'XYZ 2026-12-01 24.00 balance: $5,230.11', [['XYZ', '2026-12-01', 24]]]
    ])('%s', (_name, text, expected) => expect(found(text, 'XYZ')).toEqual(expected))

    it.each([
        ['an unknown number below', 'XYZ\n$24.00\nDec 1, 2026\n1234', 24, 'several amounts'],
        ['a bullet before the amount', '- $24.00 2026-12-01 XYZ', 24, 'dash'],
        ['a tax-exempt fund', '2026-12-01 XYZ Tax-Exempt Bond ETF dividend - $24.00', 24, 'dash'],
        ['a tax refund', 'Withholding tax refund XYZ 2026-12-01 - $3.60', 3.6, 'dash'],
        ['a tax after a dash', 'XYZ 2026-12-01 NRA tax - $3.60', -3.6, 'dash'],
        ['a dash before the date', 'XYZ dividend $24.00-Dec 1, 2026', 24, 'dash'],
        ['a dash before a word', 'XYZ 2026-12-01 $24.00- paid', 24, 'dash'],
        ['a whole amount and a quantity', '2026-12-01,XYZ,Dividend,$24,100', 24, 'several amounts']
    ])('%s', (_name, text, amount, warning) => {
        const { dividends, warnings } = read(text, 'XYZ')
        expect(dividends.map(entry => entry.amount)).toEqual([amount])
        expect(warnings.join()).toContain(warning)
    })
    it('does not call a tax-exempt fund a tax', () => {
        expect(read('2026-12-01 XYZ Tax-Exempt Bond ETF dividend $24.00', 'XYZ')).toEqual({ dividends: [{ ticker: 'XYZ', date: '2026-12-01', amount: 24 }], warnings: [], needsTicker: false })
    })
})

describe('figures that are no payment', () => {
    const check = (text: string, ticker = 'XYZ') => {
        const { dividends, warnings } = read(text, ticker)
        return { amounts: dividends.map(entry => entry.amount), warnings: warnings.join() }
    }
    it.each([
        ['an account cell before the amount', '2026-12-01\tXYZ\tDividend\tCash Account\t24.00\t5230.11', 24],
        ['an account line before the amount', 'XYZ\nDec 1, 2026\nDeposited to Account\n$24.00', 24],
        ['an amount right after the word account', 'XYZ 2026-12-01 to account $24.00', 24],
        ['shares below the amount', 'XYZ\nDec 1, 2026\n$24.00\nShares\n100', 24],
        ['a share class before the amount', '2026-12-01\tXYZ\tORDINARY SHARES\t24.00\t5230.11', 24],
        ['a balance cell before the amount', 'XYZ\t2026-12-01\tBalance\t5230.11\t$24.00', 24],
        ['two share counts', 'XYZ 2026-12-01 ORDINARY SHARES 24 Shares 100', 24],
        ['a rate, its label and the amount on three lines', 'XYZ\nDec 1, 2026\n$0.24\nper share\n$24.00', 24],
        ['a rate, a longer label and the amount in three cells', 'XYZ\t2026-12-01\t$0.24\tAmount per share\t$24.00', 24],
        ['part of one share', 'XYZ\nDec 1, 2026\nAmount per share\n$0.24\nTotal\n$0.12', 0.12],
        ['a rate, its label, shares and the amount', 'XYZ\t2026-12-01\t$0.24\tper share\t100 shares\t$24.00', 24],
        ['a tax below a rate and its label', 'XYZ\t2026-12-01\tTax withheld\t$0.24\tper share\t-$3.60', -3.6],
        ['a tax in brackets below a rate', 'XYZ\t2026-12-01\tTax withheld\t$0.24\tper share\t($3.60)', -3.6],
        ['a rate in another currency above its label', 'XYZ\t2026-12-01\tEUR 0.24\tper share\t$24.00', 24],
        ['part of a share without a colon', 'XYZ 2026-12-01 Shares 12.25 Amount $2.94', 2.94],
        ['an account number in the next cell', 'XYZ\t2026-12-01\t24\tAccount\t12345678', 24],
        ['two numbers around shares', 'XYZ 2026-12-01 $24.00 Shares 100', 24],
        ['a unit without a space', 'XYZ 2026-12-01 24.00USD 5230.11', 5230.11],
        ['a long number alone', 'XYZ 2026-12-01 Ref 987654', 987654],
        ['shares above the date and a rate below', '100 shares XYZ\nDec 1, 2026\n0.24', 0.24]
    ])('asks to check %s', (_name, text, amount) => {
        expect(check(text)).toEqual({ amounts: [amount], warnings: expect.stringContaining('Check') })
    })
    it.each([
        ['an account number', 'Account 1234-5678\nXYZ\nDec 1, 2026\n$24.00'],
        ['an account number in the line', '12/01/2026 XYZ Dividend Account 1234-5678 $24.00'],
        ['a masked account number', 'XYZ 2026-12-01 $24.00 Account ending in ...1234'],
        ['a rate in the next cell', 'XYZ\t2026-12-01\t$24.00\tper share $0.24'],
        ['a time', 'XYZ 2026-12-01 $24.00 at 10:30'],
        ['non-breaking spaces', 'XYZ 1\u00a0Dec\u00a02026 100\u00a0shares 0.24\u00a0per share $24.00'],
        ['parts of shares', 'XYZ\t2026-12-01\tShares: 112.25\t$24.00'],
        ['a rate with two spaces in its label', 'XYZ 2026-12-01 Amount per  share $0.24 Total $24.00'],
        ['a rate with its label on two lines', 'XYZ\nDec 1, 2026\nAmount per\nshare\n$0.24\nTotal\n$24.00'],
        ['a month after the amount', 'XYZ\t2026-12-01\t$24.00\tDecember 2026'],
        ['a month after the amount in the line', 'XYZ 2026-12-01 $24.00 December 2026'],
        ['a tax rate', 'XYZ 2026-12-01 15% bracket $24.00']
    ])('leaves out %s', (_name, text) => expect(check(text)).toEqual({ amounts: [24], warnings: '' }))

    it('does not book the header of an account', () => {
        for (const line of ['Account 1234-5678 12/01/2026', 'Account no. Z12-345678 12/01/2026']) expect(check(line).amounts).toEqual([])
    })
    it('does not take cents for the amount of "account USD1024.50"', () => {
        for (const currency of ['USD', 'EUR']) expect(check(`XYZ\nDec 1, 2026\nDeposited to account ${currency}1024.50`).amounts).toEqual([])
    })
    it('does not mistake a total for a payment', () => {
        for (const text of ['XYZ\n24\nDec 1, 2026\nXYZ\n22\nNov 1, 2026\nTotal $46.00', 'Total $46.00\nXYZ\nDec 1, 2026\n24\nXYZ\nNov 1, 2026\n22']) {
            expect(check(text)).toEqual({ amounts: [], warnings: expect.stringContaining('empty line') })
        }
    })
    it('does not take the first word of a company after a date for a ticker', () => {
        expect(check('Dividend for 2026-12-01 APPLE INC 24.00', 'AAPL')).toEqual({ amounts: [24], warnings: expect.stringContaining('named no ticker') })
        expect(read('Dividend for 2026-12-01 APPLE INC 24.00').needsTicker).toBe(true)
    })
    it('does not book a rate alone', () => {
        for (const text of ['XYZ 2026-12-01 Amount per  share $0.24', 'XYZ\nDec 1, 2026\nAmount per\nshare\n$0.24']) expect(check(text).amounts).toEqual([])
    })
    it.each([
        ['Total $46.75\nXYZ\nDec 1, 2026\n24.25\nXYZ\nNov 1, 2026\n22.5'], ['XYZ\n22.5\nDec 1, 2026\nXYZ\n24.25\nNov 1, 2026\nTotal $46.75'],
        ['Total $46.25\nXYZ\nDec 1, 2026\n24.25\nXYZ\nNov 1, 2026\n22']
    ])('refuses a list with a total and amounts in other styles: %j', text => expect(check(text).amounts).toEqual([]))
    it('asks for the ticker when a code beside the date may not be it', () => {
        expect(read('12/01/2026 ABC\tCoca Cola Co\t$24.00').needsTicker).toBe(true)
        expect(read('12/01/2026 JNL\tCoca Cola Co\t$24.00')).toMatchObject({ dividends: [{ ticker: '' }], needsTicker: true })
        expect(check('12/01/2026 DEP\tApple Inc\t$24.00', 'AAPL')).toEqual({ amounts: [24], warnings: expect.stringContaining('named no ticker') })
    })
    it('does not take a month for a ticker', () => {
        expect(found('Dividend DEC 2026\t12/01/2026\t$24.00')).toEqual([['', '2026-12-01', 24]])
        expect(check('DEC 2026\t12/01/2026\t$24.00').amounts).toEqual([24])
    })
    it('accepts a large amount with one decimal', () => expect(check('2026-12-01,XYZ,Dividend,1024.5')).toEqual({ amounts: [1024.5], warnings: '' }))
    it.each(['Non-NRA', 'NRA exempt', 'NRA tax exempt'])('does not call a payment a tax: %s', label => {
        expect(check(`XYZ 2026-12-01 ${label} dividend $24.00`)).toEqual({ amounts: [24], warnings: '' })
        expect(check(`XYZ 2026-12-01 ${label} dividend - $24.00`).amounts).toEqual([24])
    })
    it('asks to check an NRA tax without a minus', () => {
        expect(check('XYZ 12/01/2026 NRA Adj $3.60')).toEqual({ amounts: [3.6], warnings: expect.stringContaining('tax') })
    })
    it('finds a ticker beside the date', () => {
        const line = 'Dec 1, 2026 ABC\tAlphabet Dividend\t$9.00'
        expect(check(line)).toEqual({ amounts: [], warnings: expect.stringContaining('ABC') })
        expect(found(line)).toEqual([['ABC', '2026-12-01', 9]])
    })
    it.each(['December 2026', '2 payments', 'Q4 2026'])('reads a list below the heading %s', heading => {
        expect(check(`${heading}\nXYZ\nDec 1, 2026\n$24.00\nXYZ\nDec 15, 2026\n$22.00`).amounts).toEqual([24, 22])
    })
})
