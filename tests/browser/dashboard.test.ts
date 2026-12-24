// The dashboard shows how the open positions stand, and a dot at each one that needs attention.
import { cells, databaseText, expect, openApp, soldPut, test } from './helpers'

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
    // The share price also puts a dot at the position, which explains itself.
    const dot = page.getByRole('img', { name: /short 50P ITM by \$3\.00/ })
    await (width < 640 ? dot.click() : dot.hover())
    await expect(page.locator('.attention-popup')).toContainText('short 50P ITM by $3.00')
    await expect(page.locator('.attention-popup__action').first()).not.toBeEmpty()
    // The table starts on the first screen.
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toHaveCount(0)
    if (width > 640) expect((await page.locator('#active-positions-table').boundingBox())!.y).toBeLessThan(600)
})
