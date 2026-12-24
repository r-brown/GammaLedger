// Keeping a journal: the first visit, adding and editing a trade, and finding it again later.
import { cells, databaseText, DATABASE, expect, fillLeg, headline, openApp, ready, RECOVERY, show, soldPut, test } from './helpers'

test('the first visit shows the disclaimer and sample trades, and sends nothing to anyone', async ({ page, outside }) => {
    await page.goto('./')
    await ready(page)
    await page.getByRole('button', { name: 'Agree', exact: true }).click()
    await expect(page.locator('#disclaimer-banner')).toBeHidden()
    await expect(page.locator('#current-file-name')).toContainText('Sample Database')
    for (const view of ['trades-list', 'credit-playbook', 'watchlist', 'add-trade', 'import', 'settings', 'dashboard']) await show(page, view)
    expect(outside).toEqual([])
    await page.reload()
    await ready(page)
    await expect(page.locator('#disclaimer-banner')).toBeHidden()
})

test('a trade can be added, closed later, and is still there after a reload', async ({ page }) => {
    await openApp(page, databaseText([]))
    await show(page, 'add-trade')
    await page.locator('#ticker').fill('xyz')
    await page.getByRole('combobox', { name: 'Strategy' }).fill('secured')
    await page.keyboard.press('Enter')
    const legs = page.locator('.trade-leg')
    await fillLeg(legs.first(), { orderType: 'STO', type: 'PUT', quantity: '2', executionDate: '2026-11-02', expirationDate: '2027-02-19', strike: '50', premium: '2', fees: '1.30' })
    // 400 - 1.30 = 398.70; two contracts at 50 are 10,000; 50 - 398.70 / 200 = 48.01.
    await expect(page.locator('#trade-figures')).toHaveText(/Net credit \$398\.70\s*Max risk \$9,601\.30\s*Break-even \$48\.01/)
    await page.getByRole('button', { name: 'Save Trade' }).click()

    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveText(['XYZ'])
    await cells(page, 'actions').getByRole('button', { name: 'Edit' }).click()
    await expect(legs.locator('.trade-leg__line')).toContainText(['Sell to open'])
    await expect(legs.first().locator('[data-leg-field="strike"]')).toBeHidden()
    await page.locator('#add-leg-button').click()
    await fillLeg(legs.nth(1), { orderType: 'BTC', type: 'PUT', quantity: '-1', executionDate: '2026-11-10', expirationDate: '2027-02-19', strike: '50', premium: '0.5', fees: '1.30' })
    await legs.nth(1).getByRole('button', { name: 'Done' }).click()
    await legs.nth(1).locator('.trade-leg__line').click()
    // One row, from left to right; a closing leg cannot be closed again.
    const labels = await legs.nth(1).locator('.trade-leg__row .form-label').evaluateAll(all => all
        .map(label => ({ text: label.textContent, ...label.getBoundingClientRect().toJSON() })).sort((a, b) => a.y - b.y || a.x - b.x))
    expect(new Set(labels.map(label => label.y)).size).toBe(1)
    expect(labels.map(label => label.text)).toEqual(['Side', 'Effect', 'Trade date', 'Qty', 'Type', 'Strike', 'Expiration', 'Premium / share', 'Fees', 'Stock price'])
    await expect(legs.nth(1).getByRole('button', { name: 'Close leg' })).toBeHidden()
    await legs.nth(1).getByRole('button', { name: 'Done' }).click()
    // The browser refuses the quantity: the closed line opens and shows it.
    await page.getByRole('button', { name: /^(Save|Update) Trade$/ }).click()
    await expect(legs.nth(1).locator('[data-leg-field="quantity"]')).toBeFocused()
    await fillLeg(legs.nth(1), { quantity: '2' })
    await expect(page.locator('.trade-legs-day')).toHaveText([/Nov 2, opened\s*\+\$398\.70/, /Nov 10, closed\s*−\$101\.30/])
    await page.getByRole('button', { name: /^(Save|Update) Trade$/ }).click()

    // 2 x 100 x (2.00 - 0.50) - 2.60 in fees = 297.40
    const check = async () => {
        await show(page, 'trades-list')
        await expect(cells(page, 'pl')).toContainText(['+$297.40'])
        await expect(cells(page, 'exitDate')).toHaveText(['Nov 10, 2026'])
        await show(page, 'dashboard')
        await expect(headline(page, 'Realized')).toHaveText('+$297')
    }
    await check()
    await page.reload()
    await ready(page)
    await check()
})

test('a trade can be deleted', async ({ page }) => {
    await openApp(page, databaseText([soldPut('T1', 'XYZ'), soldPut('T2', 'ABC')]))
    page.on('dialog', dialog => dialog.accept())
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveCount(2)
    // The result comes right after the strategy, without scrolling sideways.
    const columns = await page.locator('#trades-table .ag-header-cell:visible').evaluateAll(all => all
        .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x).map(cell => cell.getAttribute('col-id')))
    expect(columns.slice(columns.indexOf('strategy'), columns.indexOf('strategy') + 4)).toEqual(['strategy', 'pl', 'roi', 'status'])
    const more = page.getByRole('button', { name: 'More for ABC' })
    await more.click()
    await page.keyboard.press('Escape')
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.click()
    await page.getByRole('button', { name: 'Delete trade' }).click()
    await expect(cells(page, 'ticker')).toHaveText(['XYZ'])
    await page.reload()
    await ready(page)
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker')).toHaveText(['XYZ'])
})

test('a stored database that cannot be read is kept, and the user is told', async ({ page }) => {
    await openApp(page, '{"trades": [{"id"')
    await expect(page.getByRole('alert')).toContainText('Your saved database could not be opened')
    await expect(page.locator('#current-file-name')).not.toContainText('Sample')
    const kept = await page.evaluate(([database, recovery]) => [localStorage.getItem(database!), localStorage.getItem(recovery!)], [DATABASE, RECOVERY])
    expect(kept).toContain('{"trades": [{"id"')
})

test('watch price and notes can be written in the watchlist', async ({ page }) => {
    await openApp(page, databaseText([]))
    await show(page, 'watchlist')
    await page.getByLabel('Tickers to add to watchlist').fill('xyz')
    await page.getByRole('button', { name: '+ Add' }).click()
    for (const [column, value] of [['targetPrice', '45.5'], ['notes', 'wait for the dip']] as const) {
        await cells(page, column).dblclick()
        await page.keyboard.type(value)
        await page.keyboard.press('Enter')
    }
    const check = async () => {
        await expect(cells(page, 'ticker')).toContainText(['XYZ'])
        await expect(cells(page, 'targetPrice')).toContainText(['45.50'])
        await expect(cells(page, 'notes')).toContainText(['wait for the dip'])
    }
    await check()
    await page.reload()
    await ready(page)
    await show(page, 'watchlist')
    await check()
})
