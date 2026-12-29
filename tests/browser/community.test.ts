// Sharing a trade or an idea, and opening an idea from its link. Nothing may be sent anywhere.
import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { DATABASE, databaseText, expect, openApp, ready, show, soldPut, test } from './helpers'

const withWatchlist = (watchlist: unknown[]) => JSON.stringify({ ...JSON.parse(databaseText([soldPut()])), watchlist })
const SOFI = { ticker: 'SOFI', rating: null, notes: 'My private note', addedDate: '2026-12-01', targetPrice: 25, targetDirection: 'down' }
const stored = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).watchlist, DATABASE)
const dialog = (page: Page) => page.getByRole('dialog')
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())
async function problems(page: Page) {
    const { violations } = await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
    return violations.map(({ id, nodes }) => `${id}: ${nodes[0].html.slice(0, 160)}`)
}
async function openIdeaWindow(page: Page) {
    await show(page, 'watchlist')
    await page.locator('#watchlist-grid .ag-row').first().locator('[col-id="notes"], [col-id="addedDate"]').first().click()
    await page.getByRole('button', { name: 'Share an idea about SOFI' }).click()
}

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test('an idea goes out as text and comes back in through its link, without any request', async ({ page, outside }) => {
    await openApp(page, withWatchlist([SOFI]))
    await openIdeaWindow(page)
    const copy = dialog(page).getByRole('button', { name: 'Copy text' })
    await expect(copy).toBeDisabled()
    await expect(dialog(page).getByLabel('Thesis')).toHaveValue('My private note')
    await dialog(page).getByLabel('Your view').selectOption('bullish')
    await expect(dialog(page)).toContainText('starts with your private notes')
    // The button fades in; its contrast counts once it is there.
    await expect(copy).toHaveCSS('opacity', '1')
    expect(await problems(page)).toEqual([])
    await dialog(page).getByLabel('Thesis').fill('Deposits keep growing')
    await copy.click()
    await expect(dialog(page)).toContainText('Text copied')
    // Said once, in the window, and not also in a message behind it.
    await expect(page.getByText('Text copied')).toHaveCount(1)
    const text = (await clipboard(page)).replace(/\r\n/g, '\n')
    expect(text).toContain('**SOFI · Bullish**')
    expect(text).toBe(await page.locator('.share-item__text').textContent())
    const link = text.match(/https:\/\/gammaledger\.com\/app\/(#\/idea\?d=[\w-]+)$/)!

    // Another member, with a journal of their own that is already open.
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [DATABASE, databaseText([soldPut()])] as const)
    await page.reload()
    await ready(page)
    await page.evaluate(hash => { location.hash = hash }, link[1])
    await expect(dialog(page)).toContainText('Deposits keep growing')
    expect(page.url()).not.toContain('idea')
    expect(await stored(page) ?? []).toEqual([])
    await dialog(page).getByRole('button', { name: 'Add to watchlist' }).click()
    await expect(page.locator('#page-title')).toHaveText('Watchlist')
    expect(await stored(page)).toMatchObject([{ ticker: 'SOFI', targetPrice: 25, targetDirection: 'down', notes: expect.stringContaining('Deposits keep growing') }])
    expect(outside).toEqual([])
})

test('a first visit through a link asks for the disclaimer, then for an own journal', async ({ page }) => {
    const data = Buffer.from(JSON.stringify({ v: 1, ticker: 'SOFI', view: 'neutral', thesis: '<img src=x>' })).toString('base64url')
    await page.goto(`./#/idea?d=${data}`)
    await expect(page.locator('#disclaimer-banner')).toBeVisible()
    await expect(page.locator('.received-idea')).toHaveCount(0)
    expect(page.url()).not.toContain('idea')
    await page.getByRole('button', { name: 'Agree' }).click()
    const card = page.locator('.received-idea')
    await expect(card).toContainText('<img src=x>')
    await expect(page.locator('#disclaimer-banner')).toBeHidden()
    expect(await problems(page)).toEqual([])
    await card.getByRole('button', { name: 'Start my own journal' }).click()
    await card.getByRole('button', { name: 'Add to watchlist' }).click()
    expect(await stored(page)).toMatchObject([{ ticker: 'SOFI' }])
})

test('a damaged link changes nothing', async ({ page }) => {
    await openApp(page, withWatchlist([SOFI]))
    await page.evaluate(() => { location.hash = '#/idea?d=damaged' })
    await expect(page.getByRole('alert')).toContainText('damaged')
    await expect(dialog(page)).toHaveCount(0)
    expect(await stored(page)).toMatchObject([SOFI])
})

test('an added idea stays when the notes field of its ticker had the focus', async ({ page }) => {
    const watchlist = [{ ticker: 'SOFI', rating: null, notes: 'Mine', addedDate: '2026-12-01' }]
    await openApp(page, JSON.stringify({ ...JSON.parse(databaseText([soldPut()])), watchlist }))
    await show(page, 'watchlist')
    await page.locator('#watchlist-grid .ag-row [col-id="addedDate"], #watchlist-grid .ag-row [col-id="notes"]').first().click()
    await page.locator('.watchlist-notes-input').click()
    const d = Buffer.from(JSON.stringify({ v: 1, ticker: 'SOFI', view: 'bullish', thesis: 'Theirs' })).toString('base64url')
    await page.evaluate(h => { location.hash = h }, `#/idea?d=${d}`)
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    await page.waitForTimeout(500)
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!).watchlist[0].notes, DATABASE)).toContain('Theirs')
})

test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })
    test('a warning shows where the choice was made', async ({ page }) => {
        const put = soldPut(), [sold] = put.legs
        await openApp(page, databaseText([{ ...put, legs: [{ ...sold, quantity: 2 }, { ...sold, id: 'T1-L2', orderType: 'BTC', premium: 1, executionDate: '2026-12-01' }] }]))
        await page.locator('.dashboard-view .ag-row').first().click()
        await page.getByRole('button', { name: 'Share this XYZ trade' }).first().click()
        await dialog(page).getByLabel('Profit or loss in $').check()
        await expect(dialog(page).getByText('The number of contracts can often be worked out')).toBeInViewport({ ratio: 1 })
    })
})

for (const [name, colorScheme, viewport] of [
    ['light', 'light', { width: 1440, height: 900 }],
    ['dark', 'dark', { width: 1440, height: 900 }],
    ['on a phone', 'light', { width: 390, height: 844 }]
] as const) {
    test.describe(name, () => {
        test.use({ colorScheme, viewport })
        test(`a trade is shared with the chosen fields only (${name})`, async ({ page, outside }, info) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await openApp(page, databaseText([{ ...soldPut(), notes: 'My private note' }]))
            await page.locator('.dashboard-view .ag-row').first().click()
            await page.getByRole('button', { name: 'Share this XYZ trade' }).first().screenshot({ path: info.outputPath('button.png') })
            await page.getByRole('button', { name: 'Share this XYZ trade' }).first().click()
            const text = page.locator('.share-item__text')
            await expect(text).toContainText('Sold 50P 19 Feb 2027 at 2.00')
            await expect(dialog(page).getByLabel('Profit or loss in $')).not.toBeChecked()
            await expect(dialog(page).getByLabel('Number of contracts')).not.toBeChecked()
            await expect(text).not.toContainText('private')
            await page.screenshot({ path: info.outputPath('share.png') })
            expect(await problems(page)).toEqual([])
            expect(await dialog(page).evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
            // The buttons stay in view, however long the choices are.
            await expect(dialog(page).getByRole('button', { name: 'Copy text' })).toBeInViewport({ ratio: 1 })
            await expect(dialog(page).getByRole('link', { name: 'Open Discord' })).toBeInViewport({ ratio: 1 })

            await dialog(page).getByLabel('Prices per share').uncheck()
            await expect(text).not.toContainText('2.00')
            await dialog(page).getByLabel('Ask for opinions').check()
            await expect(dialog(page).getByRole('button', { name: 'Copy text' })).toBeDisabled()
            await dialog(page).getByLabel('Your question').fill('Roll it?')
            await expect(text).toContainText('Roll it?')
            await dialog(page).getByRole('button', { name: 'Copy image' }).click()
            await expect(dialog(page)).toContainText('Image copied')
            expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain('image/png')
            const download = page.waitForEvent('download')
            await dialog(page).getByRole('button', { name: 'Save PNG' }).click()
            expect((await download).suggestedFilename()).toBe('gammaledger-trade.png')

            // The choice of fields stays, the words do not.
            await page.keyboard.press('Escape')
            await expect(dialog(page)).toHaveCount(0)
            await page.getByRole('button', { name: 'Share this XYZ trade' }).first().click()
            await expect(dialog(page).getByLabel('Prices per share')).not.toBeChecked()
            await expect(dialog(page).getByLabel('Comment (optional)')).toHaveValue('')
            expect(outside).toEqual([])
        })
    })
}
