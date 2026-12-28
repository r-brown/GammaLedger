// A dividend from the paste box to the dashboard, and back into the form.
import { cells, databaseText, expect, headline, openApp, ready, show, test } from './helpers'

const stock = { id: 'S', ticker: 'XYZ', strategy: 'Wheel', legs: [
    { id: 'S-L1', orderType: 'BTO', type: 'STOCK', quantity: 100, multiplier: 1, strike: null, premium: 50, fees: 0, executionDate: '2026-11-02', expirationDate: '' },
    { id: 'S-L2', orderType: 'STC', type: 'STOCK', quantity: 100, multiplier: 1, strike: null, premium: 52, fees: 0, executionDate: '2026-12-15', expirationDate: '' }
] }

test('pasted dividends count in the P&L and survive a reload', async ({ page }) => {
    await openApp(page, databaseText([stock]))
    // Sold for 200 more than paid.
    await expect(headline(page, 'Realized')).toHaveText('+$200')
    await show(page, 'trades-list')
    await cells(page, 'actions').getByRole('button', { name: 'Edit' }).click()
    await page.getByRole('button', { name: 'Paste dividends…' }).click()
    await page.getByLabel('Broker dividend details').fill([
        '"12/1/2026","12/1/2026","12/1/2026","XYZ","Cash Div: R/D 2026-11-14 P/D 2026-12-01 - 100 shares at 0.24","CDIV","","","$24.00"',
        'Withholding Tax,Data,USD,2026-12-01,XYZ(US0378331005) Cash Dividend USD 0.24 per Share - US Tax,-4',
        'ABC 2026-12-01 9.00'
    ].join('\n'))
    await page.getByRole('button', { name: 'Review dividends' }).click()
    await expect(page.locator('#dividend-paste-review-rows tr')).toHaveCount(2)
    await expect(page.locator('#dividend-paste-review-warnings')).toContainText('ABC')
    await page.locator('#dividend-paste-apply').click()
    // The payment with its tax, and the blank row for the next one.
    const rows = page.locator('.trade-dividend')
    await expect(rows).toHaveCount(2)
    await expect(rows.first().locator('[data-dividend-field="gross"]')).toHaveValue('24')
    await expect(rows.first().locator('[data-dividend-field="tax"]')).toHaveValue('4')
    // Enter goes to the next row and does not save the trade.
    await rows.first().locator('[data-dividend-field="note"]').press('Enter')
    await expect(page.locator('#add-trade-form')).toBeVisible()
    await expect(rows.nth(1).locator('[data-dividend-field="date"]')).toBeFocused()
    await page.getByRole('button', { name: 'Save Trade' }).click()

    // The card of the opened position, and its way back to the blank dividend row.
    await show(page, 'trades-list')
    await page.getByRole('gridcell', { name: 'Wheel', exact: true }).click()
    const card = page.locator('.pdp-dividends')
    await expect(card).toContainText('Net received+$20.00')
    // On a phone every column of its table is in view.
    const size = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 800 })
    await expect.poll(() => card.locator('.pdp-dividends__table-wrap').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    await page.setViewportSize(size)
    await card.getByRole('button', { name: 'Edit dividends' }).click()
    await expect(rows.nth(1).locator('[data-dividend-field="date"]')).toBeFocused()
    // On a narrower window the note keeps room for its text.
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(() => rows.first().locator('[data-dividend-field="note"]').evaluate(node => (node as HTMLElement).offsetWidth)).toBeGreaterThanOrEqual(140)
    await page.setViewportSize(size)

    await show(page, 'dashboard')
    // 200 + 24 - 4.
    await expect(headline(page, 'Realized')).toHaveText('+$220')
    await expect(page.locator('.bridge-row', { hasText: 'paid on shares' }).locator('.bridge-val')).toHaveText('+$20')
    await page.reload()
    await ready(page)
    await expect(headline(page, 'Realized')).toHaveText('+$220')
    await show(page, 'trades-list')
    await cells(page, 'actions').getByRole('button', { name: 'Edit' }).click()
    await expect(rows).toHaveCount(2)
    await expect(rows.first().locator('[data-dividend-field="gross"]')).toHaveValue('24')
    await expect(rows.first().locator('[data-dividend-field="tax"]')).toHaveValue('4')
})

// Three years of quarterly payments in the thousands.
const quarterly = Array.from({ length: 12 }, (_, index) => `${2024 + Math.floor(index / 4)}-${String(index % 4 * 3 + 1).padStart(2, '0')}-02`)
const large = { ...stock, legs: [{ ...stock.legs[0], quantity: 5000, executionDate: '2023-11-02' }],
    dividends: quarterly.flatMap(date => [{ date, amount: 1320 }, { date, amount: -198 }]) }

test('the dividend chart stays readable with many large payments', async ({ page }) => {
    await openApp(page, databaseText([large]))
    await show(page, 'trades-list')
    await page.getByRole('gridcell', { name: 'Wheel', exact: true }).click()
    const card = page.locator('.pdp-dividends')
    await expect(card.locator('.pdp-dividends__bar')).toHaveCount(12)
    for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        // A wide card keeps the amounts; a phone leaves them to the table.
        await expect(card.locator('.pdp-dividends__net').last()).toBeVisible({ visible: width > 390 })
        // No amount or date under a bar is wider than its column.
        await expect.poll(() => card.locator('.pdp-dividends__column > div:not(.pdp-dividends__bar)')
            .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth).map(node => node.textContent)), { message: `${width}px` }).toEqual([])
    }
})
