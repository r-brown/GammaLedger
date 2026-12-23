// A journal of many years: everything can be reached, and only what is visible is drawn.
import { cells, databaseText, expect, openApp, show, soldPut, test } from './helpers'

test('all 700 trades can be reached, but only the visible ones are drawn', async ({ page }) => {
    const trades = Array.from({ length: 700 }, (_, i) => soldPut(`T${i}`, `T${String(i).padStart(3, '0')}`))
    await openApp(page, databaseText(trades))
    await show(page, 'trades-list')
    await expect(cells(page, 'ticker').first()).toBeVisible()
    expect(await page.locator('#trades-table .ag-row').count()).toBeLessThan(120)

    await page.locator('#trades-table .ag-header-cell[col-id="ticker"]').click()
    await expect(cells(page, 'ticker').first()).toHaveText('T000')
    await page.locator('#trades-table .ag-grid-viewport').evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(cells(page, 'ticker').filter({ hasText: 'T699' })).toBeVisible()
})

test('the page does not jump while it loads, and a click right after the start counts', async ({ page }) => {
    await page.addInitScript(() => {
        const shifts: number[] = []
        Object.assign(window, { shifts })
        new PerformanceObserver(list => list.getEntries().forEach(entry => shifts.push((entry as unknown as { value: number }).value))).observe({ type: 'layout-shift', buffered: true })
        const seen = new MutationObserver(() => {
            if (!document.querySelector('#headline-strip .headline-cell')) return
            seen.disconnect()
            setTimeout(() => document.querySelector<HTMLElement>('.nav-item[data-view="settings"]')!.click())
        })
        seen.observe(document, { childList: true, subtree: true })
    })
    await openApp(page, databaseText([soldPut()]))
    await expect(page.locator('.settings-view')).toBeVisible()
    // Below 0.1 is what browsers call good.
    const total = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0))
    expect(total).toBeLessThan(0.1)
})
