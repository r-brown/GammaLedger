// A database from someone else must show up as text. Nothing in it may become part of the page.
import { choose, databaseText, expect, openApp, show, soldPut, test } from './helpers'

const HTML = '<b class="injected">x</b>'
const mark = (name: string) => `${name}${HTML}`

const hostile = (id: string, closed: boolean) => {
    const trade = soldPut(mark(id), mark('AB'))
    const leg = { ...trade.legs[0]!, id: mark(`${id}-L1`), importSource: mark('source'), externalId: mark('ext') }
    return {
        ...trade, strategy: mark('Plan'), notes: mark('note'), exitReason: mark('reason'),
        legs: closed ? [leg, { ...leg, id: mark(`${id}-L2`), orderType: 'BTC', premium: 0.5, executionDate: '2026-11-10' }] : [leg]
    }
}

test('HTML in a database is shown as text everywhere', async ({ page }) => {
    await openApp(page, databaseText([hostile('A', false), hostile('B', false), hostile('C', true)]))
    const nothing = (where: string) => expect(page.locator('.injected'), where).toHaveCount(0)
    await nothing('dashboard')

    // Every chart, with the pointer moved across it so that its tooltip opens.
    for (const tab of await page.locator('.gl-tabs [role="tab"]:visible').all()) {
        await tab.click()
        for (const chart of await page.locator('.gl-tabs__panel .echarts-chart:visible').all()) {
            await chart.scrollIntoViewIfNeeded()
            const { x, y, width, height } = (await chart.boundingBox())!
            for (const across of [0.3, 0.4, 0.45, 0.6, 0.8]) {
                await page.mouse.move(x + width * across, y + height * 0.35)
                await page.waitForTimeout(60)
                await nothing(`${await chart.getAttribute('id')} tooltip`)
            }
        }
    }
    await expect(page.locator('#winRateChart')).toContainText('Plan<b class="injected">x</b>: 1 of 1 trade won')

    for (const view of ['trades-list', 'credit-playbook', 'watchlist', 'import', 'settings', 'add-trade']) {
        await show(page, view)
        await page.waitForTimeout(300)
        await nothing(view)
    }
})

test('HTML in a broker file is shown as text', async ({ page }) => {
    await openApp(page, databaseText([]))
    await show(page, 'import')
    const row = `"11/02/2026","11/02/2026","11/03/2026","${HTML.replaceAll('"', '""')}","${HTML.replaceAll('"', '""')} 02/19/2027 Put $50.00","STO","1","$2.00","$199.96"`
    await choose(page, '#import-robinhood-input', '<b class="injected">.csv',
        `"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"\n${row}\n`)
    await expect(page.locator('#import-summary')).toContainText('.csv')
    await expect(page.locator('.injected')).toHaveCount(0)
})
