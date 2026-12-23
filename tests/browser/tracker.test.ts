// The Wheel / PMCC tracker shows prices as soon as it is opened.
import type { Page } from '@playwright/test'
import { cells, databaseText, expect, openApp, ready, show, test } from './helpers'

/** A made-up put assigned at 50: 100 shares, no call sold against them. */
const assigned = (id: string, ticker: string) => ({
    id, ticker, strategy: 'Wheel',
    legs: [
        { id: `${id}-L1`, orderType: 'STO', type: 'PUT', quantity: 1, multiplier: 100, strike: 50, premium: 2, fees: 1, executionDate: '2026-10-01', expirationDate: '2026-10-16' },
        { id: `${id}-L2`, orderType: 'BTC', type: 'PUT', quantity: 1, multiplier: 100, strike: 50, premium: 0, fees: 0, executionDate: '2026-10-16', expirationDate: '2026-10-16' },
        { id: `${id}-L3`, orderType: 'BTO', type: 'STOCK', quantity: 100, multiplier: 1, strike: 50, premium: 50, fees: 0, executionDate: '2026-10-16' }
    ]
})

/** Opens the app with a made-up Finnhub key; every quote is 53.20. */
async function openWithQuotes(page: Page) {
    await page.addInitScript(() => localStorage.setItem('GammaLedgerFinnhubConfig', JSON.stringify({ apiKey: 'made-up' })))
    await page.route(url => url.hostname === 'finnhub.io', route => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: route.request().url().includes('/quote') ? { c: 53.2, d: 0.4, dp: 0.76, h: 54, l: 52, o: 52.5, pc: 52.8, t: 1797000000 } : {}
    }))
    await openApp(page, databaseText([assigned('A', 'ONE'), assigned('B', 'TWO'), assigned('C', 'SIX')]))
}

test('every row of the tracker gets its price when the tab is opened', async ({ page }) => {
    await openWithQuotes(page)
    await page.getByRole('tab', { name: 'Wheel / PMCC Tracker' }).click()
    await expect(cells(page, 'currentPrice')).toContainText(['$53.20', '$53.20', '$53.20'])
    await expect(cells(page, 'marketValue')).toHaveText(['$5,320.00', '$5,320.00', '$5,320.00'])

    // Also after another page and back.
    await show(page, 'trades-list')
    await show(page, 'dashboard')
    await expect(cells(page, 'marketValue')).toHaveText(['$5,320.00', '$5,320.00', '$5,320.00'])
})

test.describe('in a narrow window', () => {
    test.use({ viewport: { width: 1200, height: 900 } })

    test('prices are there after scrolling to them', async ({ page }) => {
        await openWithQuotes(page)
        await ready(page)
        await page.getByRole('tab', { name: 'Wheel / PMCC Tracker' }).click()
        const grid = page.locator('#assigned-positions-table .ag-body-horizontal-scroll-viewport')
        for (const left of [5000, 0, 5000]) {
            await grid.evaluate((element, x) => { element.scrollLeft = x }, left)
            await page.waitForTimeout(300)
        }
        await expect(cells(page, 'currentPrice')).toContainText(['$53.20', '$53.20', '$53.20'])
    })
})

test.describe('when not all columns fit', () => {
    test.use({ viewport: { width: 1200, height: 900 } })

    test('the tracker has a scrollbar that reaches the last column', async ({ page }) => {
        await openWithQuotes(page)
        await page.getByRole('tab', { name: 'Wheel / PMCC Tracker' }).click()
        const bar = page.locator('#assigned-positions-table .ag-body-horizontal-scroll-viewport')
        await expect.poll(() => bar.evaluate(element => element.clientHeight)).toBeGreaterThan(0)
        await bar.evaluate(element => { element.scrollLeft = 5000 })
        await expect(page.locator('#assigned-positions-table .ag-header-cell[col-id="notes"]')).toBeInViewport()
    })
})
