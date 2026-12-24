// Getting around: addresses, the header, its menu, and the keyboard.
import type { Page } from '@playwright/test'
import { databaseText, expect, openApp, ready, show, soldPut, test } from './helpers'

const title = (page: Page) => page.locator('#page-title')

test('Back and Forward move between pages, and a reload stays on the page', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await show(page, 'watchlist')
    await show(page, 'settings')
    await page.goBack()
    await expect(title(page)).toHaveText('Watchlist')
    await page.goBack()
    await expect(title(page)).toHaveText('Dashboard')
    await page.goForward()
    await expect(title(page)).toHaveText('Watchlist')
    await page.reload()
    await expect(page.locator('.watchlist-view')).toBeVisible()
    await expect(page.locator('.nav-item[aria-current="page"]')).toHaveText(/Watchlist/)
})

test('an address that does not exist opens the dashboard', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await page.goto('./#/nowhere')
    await page.reload()
    await ready(page)
    await expect(title(page)).toHaveText('Dashboard')
})

test('a trade that is being typed in survives a look at another page', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await show(page, 'add-trade')
    await page.locator('#ticker').fill('ABC')
    await page.locator('[data-leg-field="strike"]').first().fill('42')
    await show(page, 'dashboard')
    await page.goBack()
    await expect(page.locator('#ticker')).toHaveValue('ABC')
    await expect(page.locator('[data-leg-field="strike"]').first()).toHaveValue('42')
})

test('the file menu opens with a click and closes with Escape', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await expect(page.locator('#load-database-btn')).toBeHidden()
    await page.locator('#file-menu-btn').click()
    await expect(page.locator('#load-database-btn')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#load-database-btn')).toBeHidden()
    await expect(page.locator('#file-menu-btn')).toBeFocused()
})

test('search opens from the header, and g p opens the Credit Playbook', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await page.locator('#command-palette-btn').click()
    await expect(page.locator('#command-palette')).toBeVisible()
    await page.locator('#command-palette-input').fill('playbook')
    await expect(page.locator('#command-palette-list')).toContainText('Go to Credit Playbook')
    await page.keyboard.press('Escape')
    await page.keyboard.press('g')
    await page.keyboard.press('p')
    await expect(title(page)).toHaveText('Credit Playbook')
})

for (const width of [390, 768, 1024, 1440]) {
    test(`at ${width} px the header is one row, stays in view and covers nothing`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 })
        await openApp(page)
        const header = (await page.locator('.app-header').boundingBox())!
        expect(header.height).toBeLessThanOrEqual(64)
        await page.mouse.move(width - 40, 500)
        await page.mouse.wheel(0, 1500)
        await page.waitForTimeout(300)
        expect((await page.locator('.app-header').boundingBox())!.y).toBe(0)
        for (const id of ['#save-database-btn', '#ai-chat-toggle', '#file-menu-btn']) {
            const { x, y, width: size, height } = (await page.locator(id).boundingBox())!
            expect(x >= 0 && x + size <= width && y >= 0 && y + height <= header.height, `${id} is inside the header`).toBe(true)
        }
    })
}
