// The legs of the trade form stay where they are while they are opened and closed.
import type { Page } from '@playwright/test'
import { cells, databaseText, expect, openApp, show, test } from './helpers'

const put = (orderType: string, strike: number, expirationDate: string, premium: number, executionDate: string) => ({
    id: `${orderType}-${strike}`, orderType, type: 'PUT', quantity: 1, multiplier: 100, strike, expirationDate, premium, executionDate, fees: 1
})
const rolled = { id: 'R', ticker: 'XYZ', strategy: 'Cash-Secured Put', legs: [
    put('STO', 50, '2026-05-15', 1.2, '2026-04-14'), put('BTC', 50, '2026-05-15', 0.45, '2026-05-04'), put('STO', 48, '2026-06-18', 1.35, '2026-05-04'),
    put('BTC', 48, '2026-06-18', 2.1, '2026-06-04'), put('STO', 47, '2027-01-15', 2.6, '2026-06-04')
] }
const edit = async (page: Page) => {
    await openApp(page, databaseText([rolled]))
    await show(page, 'trades-list')
    await cells(page, 'actions').getByRole('button', { name: 'Edit' }).click()
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
    test(`at ${width} px a leg stays in place when it is opened and closed`, async ({ page }) => {
        await openApp(page, databaseText([rolled]))
        await page.setViewportSize({ width, height })
        await page.goto('./#/trades-list')
        await cells(page, 'actions').getByRole('button', { name: 'Edit' }).click()
        const lines = page.locator('.trade-leg__line'), editors = page.locator('.trade-leg__editor:visible')
        for (const index of [4, 1, 2]) {
            const line = lines.nth(index)
            // Low on the screen, where the entry row does not fit below the line.
            await line.evaluate(element => window.scrollBy(0, element.getBoundingClientRect().bottom - window.innerHeight + 190))
            const top = () => line.evaluate(element => Math.round(element.getBoundingClientRect().top))
            const before = await top()
            await line.click()
            await page.waitForTimeout(300)
            expect(Math.abs(await top() - before), `leg ${index + 1} opened`).toBeLessThan(3)
        }
        await expect(editors).toHaveCount(3)
        const before = await lines.nth(2).evaluate(element => Math.round(element.getBoundingClientRect().top))
        await lines.nth(2).click()
        await page.waitForTimeout(300)
        expect(Math.abs(await lines.nth(2).evaluate(element => element.getBoundingClientRect().top) - before), 'leg 3 closed').toBeLessThan(3)
        await expect(editors).toHaveCount(2)
    })
}

test('the status and the notes come right after the trade', async ({ page }) => {
    await edit(page)
    await expect(page.locator('#add-trade-form .form-section h2')).toHaveText(['Trade', 'Status and notes', 'Legs', 'Dividends'])
})
