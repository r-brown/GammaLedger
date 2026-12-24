// The app open in two tabs, and opening a file while changes are not saved: nothing gets lost.
import type { Page } from '@playwright/test'
import { cells, chooseFromFileMenu, databaseText, DATABASE, expect, fillLeg, openApp, ready, show, soldPut, test } from './helpers'

async function addTrade(page: Page, ticker: string) {
    await show(page, 'add-trade')
    await page.locator('#ticker').fill(ticker)
    await page.locator('#strategy').selectOption('Cash-Secured Put')
    await fillLeg(page.locator('.trade-leg').first(), { orderType: 'STO', type: 'PUT', quantity: '1', executionDate: '2026-11-02', expirationDate: '2027-02-19', strike: '50', premium: '2', fees: '1' })
    await page.getByRole('button', { name: 'Save Trade' }).click()
}

test('trades added in two tabs are all kept, and each tab shows them', async ({ page, context }) => {
    await openApp(page, databaseText([soldPut('T1', 'ONE')]))
    const second = await context.newPage()
    await second.clock.setFixedTime(new Date('2026-12-23T12:00:01-05:00'))
    await second.goto('./')
    await ready(second)

    await addTrade(page, 'TWO')
    await show(second, 'trades-list')
    await expect(cells(second, 'ticker')).toHaveCount(2)
    await addTrade(second, 'SIX')
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveCount(3)
    const tickers = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).trades.map((trade: { ticker: string }) => trade.ticker), DATABASE)
    expect(tickers).toEqual(['ONE', 'TWO', 'SIX'])
})

test('after a reload, the file and the unsaved changes are remembered', async ({ page }) => {
    await page.addInitScript(() => {
        const file = async () => (await navigator.storage.getDirectory()).getFileHandle('journal.json', { create: true })
        Object.assign(window, { showSaveFilePicker: file, showOpenFilePicker: async () => [await file()] })
    })
    await openApp(page, databaseText([soldPut('T1', 'ONE')]))
    await page.locator('#save-database-btn').click()
    await expect(page.locator('.toast', { hasText: 'saved successfully' })).toBeVisible()
    await page.reload()
    await ready(page)

    // Saving goes to the same file without a dialog.
    await page.evaluate(() => Object.assign(window, { showSaveFilePicker: () => { throw new Error('asked again') } }))
    await page.locator('#save-database-btn').click()
    await expect(page.locator('.toast', { hasText: 'saved successfully' })).toBeVisible()

    // Unsaved changes survive a reload as such, and opening a file asks first.
    await addTrade(page, 'TWO')
    await page.reload()
    await ready(page)
    await expect(page.locator('#unsaved-indicator')).toBeVisible()
    const asked: string[] = []
    page.on('dialog', dialog => { asked.push(dialog.message()); return dialog.dismiss() })
    await chooseFromFileMenu(page, 'Load Database')
    await expect.poll(() => asked.length).toBe(1)
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveCount(2)
})

test('a tab that starts blank asks before it replaces unsaved changes in this browser', async ({ page }) => {
    await openApp(page, databaseText([soldPut('T1', 'ONE')]))
    await addTrade(page, 'TWO')
    await page.evaluate(() => localStorage.setItem('GammaLedgerStartupBehavior', 'manual'))
    const asked: string[] = []
    page.on('dialog', dialog => { asked.push(dialog.message()); return dialog.dismiss() })
    await page.reload()
    await ready(page)
    expect(asked).toEqual([])

    await addTrade(page, 'SIX')
    await expect.poll(() => asked.length).toBe(1)
    await expect(page.locator('.toast', { hasText: 'was not replaced' })).toBeVisible()
    const tickers = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).trades.map((trade: { ticker: string }) => trade.ticker), DATABASE)
    expect(tickers).toEqual(['ONE', 'TWO'])
})
