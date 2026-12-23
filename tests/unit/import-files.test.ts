// Reading broker files: what a row in the file says is what ends up in the journal.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './helpers/app'
import type { TestContext } from './helpers/context'

const zone = process.env.TZ
afterEach(() => { process.env.TZ = zone; vi.restoreAllMocks() })

const RH = '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"'
const rh = (date: string, instrument: string, description: string, code: string, quantity: string, price: string, amount: string, process = date) =>
    `"${date}","${process}","${date}","${instrument}","${description}","${code}","${quantity}","${price}","${amount}"`
const readRh = (...rows: string[]) => createApp().parseRobinhoodCsv([RH, ...rows].join('\n')).transactions

describe('Robinhood file', () => {
    it('reads an option order; 2 x 1.50 x 100 = 300, so 299.90 means 0.10 fees', () => {
        expect(readRh(rh('11/2/2026', 'XYZ', 'XYZ 2/19/2027 Put $1,050.00', 'STO', '2', '$1.50', '$299.90'))).toMatchObject([{
            tradeDate: '2026-11-02', ticker: 'XYZ', orderType: 'STO', optionType: 'PUT', strike: 1050, expiration: '2027-02-19', quantity: 2, price: 1.5, total: 299.9, fees: 0.1, category: 'OPTION', tag: 'SELLOPT'
        }])
    })

    it('does not call a large difference a fee', () => {
        expect(readRh(rh('11/2/2026', 'XYZ', 'XYZ 2/19/2027 Call $50.00', 'BTO', '1', '$1.00', '($150.00)'))[0]).toMatchObject({ fees: 0, total: -150, tag: 'BUYOPT' })
    })

    it('reads share orders with their fee', () => {
        expect(readRh(
            rh('11/2/2026', 'XYZ', 'XYZ Inc', 'Buy', '10', '$20.00', '($200.00)'),
            rh('11/3/2026', 'XYZ', 'XYZ Inc', 'Sell', '10', '$21.00', '$209.95')
        )).toMatchObject([
            { orderType: 'BTO', category: 'STOCK', quantity: 10, price: 20, fees: 0, tag: 'BUYSTOCK' },
            { orderType: 'STC', category: 'STOCK', quantity: 10, price: 21, fees: expect.closeTo(0.05), tag: 'SELLSTOCK' }
        ])
    })

    it('uses the process date, or the activity date without one', () => {
        const [a, b] = readRh(rh('11/2/2026', 'XYZ', 'XYZ Inc', 'Buy', '1', '$1', '($1)', '11/3/2026'), rh('11/2/2026', 'XYZ', 'XYZ Inc', 'Buy', '1', '$1', '($1)', ''))
        expect([a.tradeDate, b.tradeDate]).toEqual(['2026-11-03', '2026-11-02'])
    })

    it('reads a description of several lines, as Robinhood writes for shares', () => {
        const transactions = readRh(
            rh('11/20/2026', 'XYZ', 'XYZ Inc\nCUSIP: 000000000\n1 XYZ Option Assigned', 'Buy', '100', '$50.00', '($5,000.00)'),
            rh('11/23/2026', 'XYZ', 'XYZ 12/18/2026 Call $55.00', 'STO', '1', '$1.00', '$100.00')
        )
        expect(transactions).toMatchObject([
            { category: 'STOCK', orderType: 'BTO', quantity: 100, price: 50, isAssignment: true, tradeDate: '2026-11-20' },
            { category: 'OPTION', orderType: 'STO', strike: 55 }
        ])
    })

    it('still reads the rows after a stray quotation mark', () => {
        expect(readRh('"note","","","","broken,"",""', rh('11/2/2026', 'XYZ', 'XYZ Inc', 'Buy', '10', '$20.00', '($200.00)'))).toMatchObject([{ ticker: 'XYZ', quantity: 10 }])
    })

    it('reads an assignment as a buy-back at 0', () => {
        expect(readRh(rh('11/20/2026', 'XYZ', 'XYZ 11/20/2026 Put $50.00', 'OASGN', '1', '', ''), rh('11/20/2026', 'XYZ', 'something else', 'OASGN', '1', '', ''))).toMatchObject([
            { orderType: 'BTC', optionType: 'PUT', quantity: 1, price: 0, isAssignment: true, memo: 'Assigned (put)' }
        ])
    })

    it('knows an assigned sale from a market sale', () => {
        expect(readRh(
            rh('11/20/2026', '', 'CUSIP: 000000000 2 xyz Options Assigned', 'Sell', '200', '$50.00', '$10,000.00'),
            rh('11/20/2026', 'XYZ', 'XYZ CUSIP: 000000000', 'Sell', '5', '$50.00', '$250.00')
        ).map((tx: TestContext) => [tx.ticker, tx.orderType, tx.isAssignment])).toEqual([['XYZ', 'STC', true], ['XYZ', 'STC', undefined]])
    })

    describe('bought shares with a CUSIP', () => {
        const PLAIN = 'XYZ Inc\nCUSIP: 000000000'
        const buy = (date: string, quantity = '100', price = '$50.00', amount = '($5,000.00)', text = PLAIN) => rh(date, 'XYZ', text, 'Buy', quantity, price, amount)
        const assigned = (date: string, contracts = '1') => rh(date, 'XYZ', `XYZ ${date} Put $50.00`, 'OASGN', contracts, '', '')
        const flags = (...rows: string[]) => readRh(...rows).filter((tx: TestContext) => tx.category === 'STOCK').map((tx: TestContext) => Boolean(tx.isAssignment))

        it('are an ordinary purchase when the file names no assignment', () => {
            const app = createApp()
            const [tx] = app.parseRobinhoodCsv([RH, buy('11/20/2026')].join('\n')).transactions
            expect(tx).toMatchObject({ orderType: 'BTO', quantity: 100, price: 50, memo: '' })
            expect(tx.isAssignment).toBeUndefined()
            // Repeat imports are recognized by this id, so it must match files imported before.
            expect(tx.externalId).toBe('RH-2026-11-20-XYZ-STOCK-ASSIGNED-1')
            expect(app.buildRobinhoodImportPayload({ transactions: [tx] }, {}).newTrades).toMatchObject([{ strategy: 'Stock Purchase', status: 'Open' }])
        })

        it('come from an assignment when another row names it', () => {
            expect(flags(buy('11/20/2026'), assigned('11/20/2026'))).toEqual([true])
            expect(flags(buy('11/23/2026'), assigned('11/20/2026'))).toEqual([true])
            expect(readRh(buy('11/20/2026'), assigned('11/20/2026'))[0].memo).toBe('Shares from put assignment')
        })

        it('may arrive in parts, or together for several assignments', () => {
            expect(flags(buy('11/20/2026'), buy('11/20/2026'), assigned('11/20/2026', '2'))).toEqual([true, true])
            expect(flags(buy('11/20/2026', '200', '$50.00', '($10,000.00)'), assigned('11/20/2026'), assigned('11/20/2026'))).toEqual([true])
        })

        it('are ordinary at another price, quantity or time than the assignment', () => {
            expect(flags(buy('11/20/2026', '100', '$49.00', '($4,900.00)'), assigned('11/20/2026'))).toEqual([false])
            expect(flags(buy('11/20/2026', '30', '$50.00', '($1,500.00)'), assigned('11/20/2026'))).toEqual([false])
            expect(flags(buy('9/1/2026'), assigned('11/20/2026'))).toEqual([false])
        })

        it('are ordinary when the assignment already has its shares', () => {
            expect(flags(buy('11/20/2026'), buy('11/20/2026', '100', '$50.00', '($5,000.00)', `${PLAIN}\n1 XYZ Option Assigned`), assigned('11/20/2026'))).toEqual([false, true])
        })
    })

    it('counts the fee of a share sale: 5 x 50 = 250, received 249.95', () => {
        expect(readRh(rh('11/20/2026', 'XYZ', 'XYZ CUSIP: 000000000', 'Sell', '5', '$50.00', '$249.95'))[0].fees).toBeCloseTo(0.05)
        expect(readRh(rh('11/20/2026', 'XYZ', 'XYZ CUSIP: 000000000', 'Sell', '5', '$50.00', ''))[0].fees).toBe(0)
        expect(readRh(rh('11/20/2026', 'XYZ', 'XYZ Inc', 'Sell', '5', '$50.00', ''))[0].fees).toBe(0)
    })

    it('leaves out rows that are no trades', () => {
        expect(readRh('', rh('11/2/2026', '', 'ACH Deposit', 'ACH', '', '', '$100.00'), rh('11/2/2026', 'XYZ', 'XYZ 2/19/2027 Put $50.00', 'OEXP', '1', '', ''), rh('', '', 'Disclaimer', '', '', '', ''))).toEqual([])
    })

    it('says what is wrong with a file it cannot read', () => {
        const app = createApp()
        expect(() => app.parseRobinhoodCsv(null)).toThrow('payload is invalid')
        expect(() => app.parseRobinhoodCsv('one line')).toThrow('no data rows')
        expect(() => app.parseRobinhoodCsv('Activity Date,Price\n1,2')).toThrow('missing headers: Process Date, Description, Trans Code, Quantity, Amount')
    })
})

describe('dates and numbers in CSV files', () => {
    it.each(['America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo'])('a date stays the same day in %s', (tz) => {
        process.env.TZ = tz
        const app = createApp()
        expect(['11/2/2026', '2026-11-02', '2026-11-02T23:30:00Z', '2026-11-02 09:30', 'Nov 2, 2026', ' 2026/11/2 '].map(app.normalizeRobinhoodDate)).toEqual(Array(6).fill('2026-11-02'))
    })

    it.each(['', null, 'soon', '25/11/2026', '2026-13-02', '2/30/2026'])('%j is no date', (value) => expect(createApp().normalizeRobinhoodDate(value)).toBe(''))

    it.each([['$1,234.50', 1234.5], ['($12.00)', -12], ['-3', -3], ['', 0], [null, 0], ['n/a', 0], [5, 5]])('%j is %j', (text, value) => expect(createApp().parseRobinhoodNumber(text)).toBe(value))

    it('Robinhood codes', () => {
        const app = createApp()
        expect(['bto', 'BTC', 'STO', ' stc ', 'Buy', 'Sell', 'CDIV', null].map(app.mapRobinhoodTransCode)).toEqual(['BTO', 'BTC', 'STO', 'STC', 'BTO', 'STC', null, null])
    })
})

const SCHWAB = '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"'
const readSchwab = (...rows: string[]) => createApp().parseSchwabCsv(['"Transactions for account ...123"', SCHWAB, ...rows].join('\r\n'))

describe('Schwab file', () => {
    it('reads option and share orders', () => {
        expect(readSchwab(
            '"11/03/2026 as of 11/02/2026","Sell to Open","XYZ 02/19/2027 1,050.00 P","PUT XYZ","2","$1.50","$1.32","$298.68"',
            '"11/03/2026","Buy","xyz","XYZ INC","10","$20.00","","-$200.00"',
            '"Transactions Total","","","","","","","$98.68"'
        )).toMatchObject({ skipped: [], transactions: [
            { tradeDate: '2026-11-03', orderType: 'STO', optionType: 'PUT', strike: 1050, expiration: '2027-02-19', quantity: 2, price: 1.5, fees: 1.32, total: 298.68 },
            { ticker: 'XYZ', category: 'STOCK', orderType: 'BTO', quantity: 10, price: 20, fees: 0 }
        ] })
    })

    it.each([['Sell to Open', 'STO'], ['Buy to Open', 'BTO'], ['Buy to Close', 'BTC'], ['sell to close', 'STC']])('reads %s', (action, orderType) => {
        expect(readSchwab(`"11/03/2026","${action}","XYZ 02/19/2027 50.00 C","","1","$1.00","",""`).transactions).toMatchObject([{ orderType, optionType: 'CALL' }])
    })

    it('names the rows it leaves out', () => {
        const row = (action: string, symbol = 'XYZ 02/19/2027 50.00 C', quantity = '1', date = '11/03/2026') => `"${date}","${action}","${symbol}","","${quantity}","","",""`
        const { transactions, skipped } = readSchwab('', row('Expired'), row('Exchange or Exercise'), row('Qualified Dividend', 'XYZ'), row('Journal'), row('Sell to Open', undefined, '0'), row('Buy', ''), row('Buy', 'XYZ', '1', 'soon'), row(''))
        expect(transactions).toEqual([])
        expect(skipped.map((entry: { action: string }) => entry.action)).toEqual(['Expired', 'Exchange or Exercise', 'Qualified Dividend', 'Journal', 'Sell to Open', 'Buy', 'Buy'])
    })

    it('reads an assignment as a buy-back at 0, and marks the shares it delivered', () => {
        const { transactions } = readSchwab(
            '"11/20/2026","Buy","XYZ","XYZ INC","100","$51.00","","-$5100.00"',
            '"11/20/2026","Buy","XYZ","XYZ INC","100","$50.00","","-$5000.00"',
            '"11/20/2026","Assigned","XYZ 11/20/2026 50.00 P","PUT","1","","",""',
            '"11/20/2026","Assigned","ABC 11/20/2026 50.00 C","CALL","1","","",""'
        )
        expect(transactions.map((tx: TestContext) => [tx.ticker, tx.orderType, tx.price, Boolean(tx.isAssignment)])).toEqual([
            ['XYZ', 'BTO', 51, false], ['XYZ', 'BTO', 50, true], ['XYZ', 'BTC', 0, true], ['ABC', 'BTC', 0, true]
        ])
    })

    it('says what is wrong with a file it cannot read', () => {
        const app = createApp()
        expect(() => app.parseSchwabCsv(5)).toThrow('payload is invalid')
        expect(() => app.parseSchwabCsv('a,b\n1,2')).toThrow('header row with Date, Action')
    })

    it('works without a fee column', () => {
        expect(createApp().parseSchwabCsv('Date,Action,Symbol,Quantity,Price,Amount\n11/03/2026,Sell,XYZ,1,2,2').transactions).toMatchObject([{ orderType: 'STC', fees: 0 }])
    })
})

it('recognizes the broker from the header row', () => {
    const app = createApp()
    expect([RH, `\n"title"\n${SCHWAB}`, 'Date,Symbol', undefined].map(raw => app.detectCsvFormat(raw))).toEqual(['robinhood', 'schwab', 'unknown', 'unknown'])
})
