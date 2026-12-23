// Reading an OFX file by the rules of the OFX standard.
import { describe, expect, it } from 'vitest'
import { createApp } from './helpers/app'

const OPTION = (inner = '') => `<OPTINFO><SECINFO><SECID><UNIQUEID>O1</UNIQUEID></SECID><SECNAME>XYZ PUT</SECNAME><TICKER>XYZ   270219P00050000</TICKER></SECINFO>${inner}</OPTINFO>`
const STOCK = '<STOCKINFO><SECINFO><SECID><UNIQUEID>S1</UNIQUEID></SECID><SECNAME>XYZ Inc</SECNAME><TICKER>XYZ</TICKER></SECINFO></STOCKINFO>'
const sale = (fields = '', { id = 'A-1', security = 'O1', type = '<OPTSELLTYPE>SELLTOOPEN</OPTSELLTYPE>' } = {}) =>
    `<SELLOPT><INVSELL><INVTRAN><FITID>${id}</FITID><DTTRADE>20261102103000.000[-5:EST]</DTTRADE><MEMO>note</MEMO></INVTRAN><SECID><UNIQUEID>${security}</UNIQUEID></SECID><UNITS>-2</UNITS><UNITPRICE>1.50</UNITPRICE>${fields}<TOTAL>298</TOTAL></INVSELL>${type}</SELLOPT>`
const file = (transactions: string, securities = OPTION() + STOCK) => `OFXHEADER:100\n\n<?xml version="1.0"?>\n<OFX><INVTRANLIST>${transactions}</INVTRANLIST><SECLIST>${securities}</SECLIST></OFX>`
const read = (raw: string) => createApp().parseOfx(raw).transactions

describe('OFX orders', () => {
    it('take the contract from its symbol', () => {
        expect(read(file(sale()))).toMatchObject([{ externalId: 'A1', orderType: 'STO', tradeDate: '2026-11-02', tradeTimeKey: '20261102103000', ticker: 'XYZ', optionType: 'PUT', strike: 50, expiration: '2027-02-19', multiplier: 100, quantity: 2, price: 1.5, memo: 'note', currency: 'USD' }])
    })

    it('take the contract from its own fields first', () => {
        const fields = '<OPTTYPE>CALL</OPTTYPE><STRIKEPRICE>55</STRIKEPRICE><DTEXPIRE>20270319</DTEXPIRE><SHPERCTRCT>10</SHPERCTRCT>'
        expect(read(file(sale('<CURSYM>EUR</CURSYM>'), OPTION(fields)))).toMatchObject([{ optionType: 'CALL', strike: 55, expiration: '2027-03-19', multiplier: 10, currency: 'EUR' }])
    })

    it('count every cost the standard names: 1.30 + 0.05 + 0.02 + 0.10 = 1.47', () => {
        const [order] = read(file(sale('<COMMISSION>1.30</COMMISSION><TAXES>0.05</TAXES><FEES>0.02</FEES><LOAD>0.10</LOAD>')))
        expect(order.fees).toBeCloseTo(1.47)
    })

    it('may use a comma as decimal sign, as the standard allows', () => {
        const raw = file(sale('<COMMISSION>1,30</COMMISSION>')).replace('1.50', '1,50')
        expect(read(raw)).toMatchObject([{ price: 1.5, fees: 1.3 }])
    })

    it('without a list of securities keep the order, with the option type from the order', () => {
        const buy = '<BUYOPT><INVBUY><INVTRAN><FITID>9</FITID><DTTRADE>20261102</DTTRADE></INVTRAN><SECID><UNIQUEID>?</UNIQUEID></SECID><UNITS>1</UNITS><UNITPRICE>1</UNITPRICE></INVBUY></BUYOPT>'
        expect(createApp().parseOfx(`<OFX><INVTRANLIST>${buy}</INVTRANLIST></OFX>`).transactions).toMatchObject([{ ticker: '', orderType: 'BTO', optionType: 'PUT', strike: null, multiplier: 100 }])
        expect(createApp().parseOfx(`<OFX><INVTRANLIST>${buy.replace('</INVBUY>', '</INVBUY><OPTBUYTYPE>BUYCALL</OPTBUYTYPE>')}</INVTRANLIST></OFX>`).transactions[0].optionType).toBe('CALL')
    })

    it('of an option listed as another kind of security take the contract from the symbol', () => {
        const other = '<OTHERINFO><SECINFO><SECID><UNIQUEID>O1</UNIQUEID></SECID><SECNAME>x</SECNAME><TICKER>XYZ270219C00060000</TICKER></SECINFO></OTHERINFO>'
        expect(read(file(sale(), other))).toMatchObject([{ ticker: 'XYZ', optionType: 'CALL', strike: 60, expiration: '2027-02-19' }])
        expect(read(file(sale(), other.replace('XYZ270219C00060000', 'XYZ something')))).toMatchObject([{ ticker: 'XYZ', strike: null }])
    })

    it('are left out without an id or details; other entries are ignored', () => {
        expect(read(file(`${sale('', { id: '' })}<SELLOPT></SELLOPT><INCOME></INCOME>`))).toEqual([])
        expect(read('<OFX><SECLIST><OPTINFO></OPTINFO><STOCKINFO><SECINFO></SECINFO></STOCKINFO></SECLIST></OFX>')).toEqual([])
    })

    it('know what each kind of order does', () => {
        const app = createApp()
        const kinds = [['BUYOPT', 'BUYTOOPEN'], ['BUYOPT', 'BUYTOCLOSE'], ['SELLOPT', 'SELLTOCLOSE'], ['SELLOPT', ''], ['BUYSTOCK', 'BUYTOCOVER'], ['BUYSTOCK', 'BUY'], ['SELLSTOCK', 'SELLSHORT'], ['SELLSTOCK', 'SELL'], ['OTHER', null]]
        expect(kinds.map(([tag, type]) => app.mapOfxOrderType(tag, type))).toEqual(['BTO', 'BTC', 'STC', 'STO', 'BTC', 'BTO', 'STO', 'STC', 'BTO'])
    })
})

it('OFX dates', () => {
    const day = (value: unknown) => createApp().parseOfxDate(value)?.toISOString() ?? null
    expect([day('20261102'), day('20261102103015'), day('270219'), day('990219')]).toEqual(['2026-11-02T00:00:00.000Z', '2026-11-02T10:30:15.000Z', '2027-02-19T00:00:00.000Z', '1999-02-19T00:00:00.000Z'])
    expect([day(''), day('none'), day('2026')]).toEqual([null, null, null])
})

describe('the text of an OFX file', () => {
    const name = (text: string) => createApp().parseOfx(`<OFX><SECLIST><STOCKINFO><SECINFO><SECID><UNIQUEID>S</UNIQUEID></SECID><SECNAME>${text}</SECNAME></SECINFO></STOCKINFO></SECLIST></OFX>`).securities.get('S').name

    it.each([
        ['A &amp; B', 'A & B'], ['&quot;A&quot; &apos;B&apos;', `"A" 'B'`], ['&#65;&#x42;', 'AB'], ['A & B', 'A & B'], ['&nope; &#xFFFFFFF; &#99999999;', '&nope; &#xFFFFFFF; &#99999999;'],
        ['<![CDATA[A & B]]>', 'A & B'], ['A<!-- hidden -->B', 'AB'], ['&lt;b&gt;', 'b']
    ])('%s is read as %s', (text, value) => expect(name(text)).toBe(value))

    it('may hold attributes, empty tags and comments', () => {
        expect(read('<OFX a="1" b = \'2\' ><!-- c --><EMPTY/><EMPTY x="1" /><INVTRANLIST></INVTRANLIST></OFX >\n')).toEqual([])
    })

    it.each([
        ['<OFX>', 'parse'], ['<OFX></OF>', 'parse'], ['<OFX></OFX></OFX>', 'parse'], ['<OFX></OFX><OFX></OFX>', 'parse'], ['<OFX></OFX>text', 'parse'], ['<OFX', 'parse'], ['<OFX <A>', 'parse'],
        ['<OFX a></OFX>', 'parse'], ['<OFX a=1></OFX>', 'parse'], ['<OFX a="1></OFX>', 'parse'], ['<OFX / a></OFX>', 'parse'], ['<OFX></OFX a>', 'parse'], ['<OFX><1></OFX>', 'parse'],
        ['<OFX><!-- </OFX>', 'parse'], ['<OFX><? </OFX>', 'parse'], ['<OFX><![CDATA[ </OFX>', 'parse'], ['<OFX></OFX><![CDATA[x]]>', 'parse'],
        ['<OFX><!ENTITY x "y"></OFX>', 'unsupported XML declarations'], ['<OFX><SCRIPT></SCRIPT></OFX>', 'unsupported active markup'], ['<OFX onload="x"></OFX>', 'unsupported active markup'], ['<OFX href="x"></OFX>', 'unsupported active markup'],
        ['<OFXX></OFXX>', 'missing OFX root'], ['nothing', 'missing OFX root']
    ])('%s is refused', (raw, reason) => expect(() => createApp().parseOfx(raw)).toThrow(reason))

    it('must be text', () => expect(() => createApp().parseOfx(null)).toThrow('payload is invalid'))
})
