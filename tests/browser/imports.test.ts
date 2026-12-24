// Broker files, chosen the way a user does. Every file is imported twice: the second time nothing may change.
import type { Page } from '@playwright/test'
import { cells, choose, databaseText, expect, openApp, ready, show, test } from './helpers'

const SCHWAB = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"12/18/2026","Sell","ABC","ABC INC","100","$105.00","","$10500.00"
"12/18/2026","Assigned","ABC 12/18/2026 105.00 C","CALL ABC","1","","",""
"11/23/2026","Sell to Open","ABC 12/18/2026 105.00 C","CALL ABC","1","$2.00","","$200.00"
"11/20/2026","Buy","ABC","ABC INC","100","$100.00","","-$10000.00"
"11/20/2026","Assigned","ABC 11/20/2026 100.00 P","PUT ABC","1","","",""
"11/10/2026","Buy to Close","XYZ 11/20/2026 48.00 P","PUT XYZ","1","$1.00","$0.65","-$100.65"
"11/10/2026","Sell to Open","XYZ 01/15/2027 50.00 P","PUT XYZ","1","$3.00","$0.65","$299.35"
"11/02/2026","Sell to Open","ABC 11/20/2026 100.00 P","PUT ABC","1","$3.00","","$300.00"`

const ROBINHOOD = `"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"
"12/01/2026","12/01/2026","12/02/2026","RHD","RHD 01/15/2027 Put $20.00","BTC","1","$0.40","($40.00)"
"11/02/2026","11/02/2026","11/03/2026","RHD","RHD 01/15/2027 Put $20.00","STO","2","$1.20","$240.00"`

const OFX = `OFXHEADER:100
<OFX><INVSTMTMSGSRSV1><INVSTMTTRNRS><INVSTMTRS><INVTRANLIST>
<SELLOPT><INVSELL><INVTRAN><FITID>F1</FITID><DTTRADE>20261102</DTTRADE></INVTRAN><SECID><UNIQUEID>O1</UNIQUEID><UNIQUEIDTYPE>CUSIP</UNIQUEIDTYPE></SECID><UNITS>-1</UNITS><UNITPRICE>2.5</UNITPRICE><COMMISSION>0.65</COMMISSION><TOTAL>249.35</TOTAL></INVSELL><OPTSELLTYPE>SELLTOOPEN</OPTSELLTYPE><SHPERCTRCT>100</SHPERCTRCT></SELLOPT>
<BUYOPT><INVBUY><INVTRAN><FITID>F2</FITID><DTTRADE>20261116</DTTRADE></INVTRAN><SECID><UNIQUEID>O1</UNIQUEID><UNIQUEIDTYPE>CUSIP</UNIQUEIDTYPE></SECID><UNITS>1</UNITS><UNITPRICE>1.0</UNITPRICE><COMMISSION>0.65</COMMISSION><TOTAL>-100.65</TOTAL></INVBUY><OPTBUYTYPE>BUYTOCLOSE</OPTBUYTYPE><SHPERCTRCT>100</SHPERCTRCT></BUYOPT>
</INVTRANLIST></INVSTMTRS></INVSTMTTRNRS></INVSTMTMSGSRSV1><SECLISTMSGSRSV1><SECLIST><OPTINFO><SECINFO><SECID><UNIQUEID>O1</UNIQUEID><UNIQUEIDTYPE>CUSIP</UNIQUEIDTYPE></SECID><SECNAME>OFQ JAN 30 PUT</SECNAME><TICKER>OFQ   270115P00030000</TICKER></SECINFO><OPTTYPE>PUT</OPTTYPE><STRIKEPRICE>30</STRIKEPRICE><DTEXPIRE>20270115</DTEXPIRE><SHPERCTRCT>100</SHPERCTRCT></OPTINFO></SECLIST></SECLISTMSGSRSV1></OFX>`

const OTHER = `Trade Date,Side,Symbol,Quantity,Price,Fees,Amount,Expiration,Strike,Type
2026-11-02,Sell to Open,MAP,1,2.00,0.65,199.35,2027-01-15,40,Put
2026-12-01,Buy to Close,MAP,1,0.50,0.65,-50.65,2027-01-15,40,Put`

/** Ticker, status and profit of every trade, by ticker. */
async function trades(page: Page) {
    await show(page, 'trades-list')
    await expect(cells(page, 'actions').first()).toBeVisible()
    const columns = await Promise.all(['ticker', 'status', 'pl'].map(column => cells(page, column).allInnerTexts()))
    return columns[0].map((ticker, row) => `${ticker.trim()} ${columns[1][row].trim()} ${columns[2][row].match(/[-+]?\$[\d,.]+/)?.[0]}`).sort()
}

for (const { broker, input, file, content, expected } of [
    // ABC, a wheel: 300 + 200 in premium, shares from 100 to 105 = 500 more, so 1,000.
    // XYZ: the roll sells for 299.35 and buys back for 100.65, whose first sale is not in the file.
    { broker: 'Schwab', input: '#import-schwab-input', file: 'schwab.csv', content: SCHWAB, expected: ['ABC CLOSED +$1,000.00', 'XYZ ROLLING +$198.70'] },
    // Sold two for 240, bought one back for 40. The app calls a partly closed position "Rolling".
    { broker: 'Robinhood', input: '#import-robinhood-input', file: 'robinhood.csv', content: ROBINHOOD, expected: ['RHD ROLLING +$200.00'] },
    // 249.35 - 100.65 = 148.70
    { broker: 'OFX', input: '#import-ofx-input', file: 'history.ofx', content: OFX, expected: ['OFQ CLOSED +$148.70'] }
]) {
    test(`a ${broker} file gives the right trades, and only once`, async ({ page }) => {
        await openApp(page, databaseText([]))
        await show(page, 'import')
        await choose(page, input, file, content)
        await expect(page.locator('#import-log')).toContainText(file)
        await expect(async () => expect(await trades(page)).toEqual(expected)).toPass({ timeout: 5000 })

        await page.reload()
        await ready(page)
        await show(page, 'import')
        await choose(page, input, file, content)
        await expect(page.locator('#import-log')).toContainText(file)
        await expect(async () => expect(await trades(page)).toEqual(expected)).toPass({ timeout: 5000 })
    })
}

test('any other file is imported by matching its columns', async ({ page }) => {
    await openApp(page, databaseText([]))
    await show(page, 'import')
    const drop = await page.evaluateHandle(content => {
        const data = new DataTransfer()
        data.items.add(new File([content], 'other.csv', { type: 'text/csv' }))
        return data
    }, OTHER)
    await page.locator('#import-dropzone').dispatchEvent('drop', { dataTransfer: drop })
    await page.locator('.csv-mapper').getByRole('button', { name: 'Import', exact: true }).click()
    await expect(page.locator('#import-log')).toContainText('other.csv')
    // 199.35 - 50.65 = 148.70
    expect(await trades(page)).toEqual(['MAP CLOSED +$148.70'])
})
