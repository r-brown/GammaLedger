// The dashboard answers the morning question first: what needs attention, and how do my positions stand.
import { cells, databaseText, expect, openApp, soldPut, test } from './helpers'

/** Expires on 24 December: one day left at the time of the tests. */
const expiring = () => {
    const trade = soldPut('SOON', 'ABC')
    return { ...trade, legs: [{ ...trade.legs[0]!, expirationDate: '2026-12-24' }] }
}

test('an urgent position is listed on top, and a click opens it in the table', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, databaseText([soldPut('T1', 'XYZ'), expiring()]))
    const row = page.locator('#attention-list').getByRole('button')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('ABC')
    await expect(row).toContainText('expires in 1d')
    // The positions start on the first screen.
    expect((await page.locator('#active-positions-table').boundingBox())!.y).toBeLessThan(600)
    await row.click()
    await expect(page.locator('#active-positions-table .ag-full-width-row')).toBeVisible()
})

for (const width of [1440, 390]) test(`the P&L of a position without an option price says what it means (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('GammaLedgerFinnhubConfig', JSON.stringify({ apiKey: 'made-up' })))
    await page.route(url => url.hostname === 'finnhub.io', route => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: route.request().url().includes('/quote') ? { c: 47, d: 0.4, dp: 0.76, h: 48, l: 46, o: 47, pc: 46.6, t: 1797000000 } : {}
    }))
    await openApp(page, databaseText([soldPut()]))
    // Sold for 200 less 1 in fees; at 47 the put with strike 50 costs 300: -101.
    await expect(cells(page, 'pl').first()).toHaveText(/[-−]\$101\.00at expiration/)
    // The share price also makes it urgent: the put is in the money.
    await expect(page.locator('#attention-list')).toContainText('short 50P ITM by $3.00')
})
