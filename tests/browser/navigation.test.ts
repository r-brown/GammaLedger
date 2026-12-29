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

for (const width of [390, 1024, 1440]) {
    test(`at ${width} px the AI Coach opens from the corner too, and the corner button does not cover Save Trade`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 })
        await openApp(page)
        const corner = page.locator('#ai-chat-corner')
        const box = (await corner.boundingBox())!
        expect(box.x + box.width).toBeGreaterThan(width - 40)
        expect(box.y + box.height).toBeGreaterThan(844 - 40)
        await corner.click()
        await page.getByRole('button', { name: /agree|accept|continue/i }).click()
        await expect(page.locator('#ai-chat-panel')).toBeVisible()
        await expect(corner).toBeHidden()
        await expect(page.locator('#ai-chat-toggle')).toHaveAttribute('aria-expanded', 'true')
        await page.locator('#ai-chat-close').click()
        await expect(corner).toBeVisible()
        await expect(corner).toHaveAttribute('aria-expanded', 'false')

        await page.goto('#/add-trade')
        const save = page.getByRole('button', { name: 'Save Trade' })
        await expect(save).toBeVisible()
        const [button, saving] = [(await corner.boundingBox())!, (await save.boundingBox())!]
        const isApart = button.x >= saving.x + saving.width || button.y + button.height <= saving.y
        expect(isApart, 'the button is beside or above Save Trade').toBe(true)
    })
}

// The menu at the side slides away, so for a moment the table has hardly any room.
test('the Edit button of a trade stays in view when a phone is turned upright', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    await openApp(page, databaseText([soldPut()]))
    await show(page, 'trades-list')
    const edit = page.locator('#trades-table').getByRole('button', { name: 'Edit' })
    await expect(edit).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(600)
    await expect(edit).toBeInViewport()
})
