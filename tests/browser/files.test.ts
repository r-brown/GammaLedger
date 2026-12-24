// Database files: saving, opening again, and not overwriting someone else's changes.
import type { Page } from '@playwright/test'
import { cells, chooseFromFileMenu, databaseText, expect, openApp, show, soldPut, test } from './helpers'

/** The file dialogs cannot be clicked by a test. They are answered with a real file in the browser's private folder. */
async function answerDialogs(page: Page) {
    await page.addInitScript(() => {
        const file = async () => (await navigator.storage.getDirectory()).getFileHandle('journal.json', { create: true })
        Object.assign(window, { showSaveFilePicker: file, showOpenFilePicker: async () => [await file()] })
    })
}
const writeFile = (page: Page, text: string) => page.evaluate(async content => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('journal.json', { create: true })
    const writable = await handle.createWritable()
    await writable.write(content)
    await writable.close()
}, text)
const readFile = (page: Page) => page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('journal.json')
    return (await handle.getFile()).text()
})

test('a saved file holds every trade and opens again', async ({ page }) => {
    await answerDialogs(page)
    await openApp(page, databaseText([soldPut('T1', 'XYZ'), soldPut('T2', 'ABC')]))
    await page.locator('#save-database-btn').click()
    await expect(page.locator('#current-file-name')).toContainText('journal.json')
    const saved = JSON.parse(await readFile(page))
    expect(saved.trades.map((trade: { id: string }) => trade.id)).toEqual(['T1', 'T2'])
    expect(saved.trades[0].legs[0]).toMatchObject({ orderType: 'STO', type: 'PUT', strike: 50, premium: 2, fees: 1 })
    // Calculated figures are worked out again on every start and do not belong in the file.
    expect(saved.trades[0]).not.toHaveProperty('pl')

    await writeFile(page, JSON.stringify({ ...saved, trades: [saved.trades[1]] }))
    await chooseFromFileMenu(page, 'Load Database')
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveText(['ABC'])
})

test.describe('when it goes wrong', () => {
    test.use({ expectedError: /^(Save error: StaleFileError|Load error: Error: "journal.json" does not appear)/ })

    test('a file changed by another device is not overwritten', async ({ page }) => {
        await answerDialogs(page)
        await openApp(page, databaseText([soldPut()]))
        await page.locator('#save-database-btn').click()
        await expect(page.locator('#current-file-name')).toContainText('journal.json')
        const other = databaseText([soldPut('T9', 'NEW')])
        await page.waitForTimeout(20)
        await writeFile(page, other)
        await page.locator('#save-database-btn').click()
        await expect(page.locator('.toast', { hasText: 'has changed on disk' })).toBeVisible()
        expect(await readFile(page)).toBe(other)
    })

    test('a file that is not a database changes nothing', async ({ page }) => {
        await answerDialogs(page)
        await openApp(page, databaseText([soldPut()]))
        await writeFile(page, 'shopping list')
        await chooseFromFileMenu(page, 'Load Database')
        await expect(page.getByRole('alert')).toContainText('does not appear to be a valid GammaLedger JSON file')
        await show(page, 'trades-list')
        await expect(cells(page, 'ticker')).toHaveText(['XYZ'])
    })
})
