// WCAG 2.2 AA on every screen, in both themes, on a desktop and on a phone.
import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { databaseText, expect, openApp, soldPut, test } from './helpers'

const VIEWS = ['dashboard', 'watchlist', 'trades-list', 'credit-playbook', 'add-trade', 'import', 'settings']
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

/** One line per kind of problem, so that a failure can be read. */
async function problems(page: Page, where: string): Promise<string[]> {
    const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze()
    return violations.map(({ id, nodes }) => `${where}: ${id} (${nodes.length}x) ${nodes[0].html.slice(0, 120)}`)
}
const show = async (page: Page, view: string) => {
    await page.evaluate(name => document.querySelector<HTMLElement>(`.nav-item[data-view="${name}"]`)!.click(), view)
    await expect(page.locator(`.${view}-view`)).toBeVisible()
}

for (const [name, colorScheme, viewport] of [
    ['light', 'light', { width: 1440, height: 900 }],
    ['dark', 'dark', { width: 1440, height: 900 }],
    ['light, on a phone', 'light', { width: 390, height: 844 }]
] as const) {
    test.describe(name, () => {
        test.use({ colorScheme, viewport })

        test(`every screen is readable and usable (${name})`, async ({ page }) => {
            test.setTimeout(60_000)
            // Without animations: a text that is still fading in has too little contrast for a moment.
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await openApp(page) // the sample data: every kind of badge, profit and warning
            const found: string[] = []
            const announcements = page.locator('.announcement-banner__slide')
            for (let index = 0; index < await announcements.count(); index++) {
                await expect(announcements.nth(index)).toBeVisible()
                found.push(...await problems(page, `announcement ${index + 1}`))
                await page.getByRole('button', { name: 'Next announcement' }).click()
            }
            for (const view of VIEWS) {
                await show(page, view)
                if (view === 'trades-list' || view === 'credit-playbook') await expect(page.locator(`.${view}-view .ag-row`).first()).toBeVisible()
                found.push(...await problems(page, view))
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${view} is too wide`).toBe(0)
            }
            await page.evaluate(() => document.querySelector('.settings-view')!.prepend(...['open', 'closed', 'assigned', 'expired', 'rolling'].map(status => {
                const badge = document.createElement('span')
                badge.className = `status-badge ${status}`
                badge.textContent = status
                return badge
            })))
            for (const tab of await page.locator('.settings-view [role="tab"]').all()) {
                await tab.click()
                found.push(...await problems(page, `settings, ${(await tab.textContent())!.trim()}`))
            }
            expect([...new Set(found)]).toEqual([])
        })
    })
}

test('an opened position keeps the table readable for screen readers', async ({ page }) => {
    await openApp(page, databaseText([soldPut()]))
    await page.locator('#active-positions-table .ag-row, .active-positions .ag-row, .dashboard-view .ag-row').first().click()
    await page.waitForTimeout(400)
    expect(await problems(page, 'position')).toEqual([])
})

test('the menu tells screen readers which page is open', async ({ page }) => {
    await openApp(page)
    await show(page, 'settings')
    await expect(page.locator('.nav-item[aria-current="page"]')).toHaveText(/Settings/)
})

test('every control outside the tables shows the keyboard focus', async ({ page }) => {
    await openApp(page)
    const invisible = new Set<string>()
    for (let step = 0; step < 30; step++) {
        await page.keyboard.press('Tab')
        const missing = await page.evaluate(() => {
            const element = document.activeElement!
            if (element === document.body || element.closest('.ag-root-wrapper')) return ''
            const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element)
            const isVisible = (outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2) || (boxShadow.includes('0px 0px 0px 3px'))
            return isVisible ? '' : element.id || element.className
        })
        if (missing) invisible.add(missing)
    }
    expect([...invisible]).toEqual([])
})

test('buttons and fields use the font of the app', async ({ page }) => {
    await openApp(page)
    const fonts = await page.evaluate(() => {
        const other = [...document.querySelectorAll<HTMLElement>('button, input, select, textarea')]
            .filter(element => !/^"Inter Variable"|mono/i.test(getComputedStyle(element).fontFamily))
        return [...new Set(other.map(element => element.id || element.className))]
    })
    expect(fonts).toEqual([])
})

for (const view of ['dashboard', 'trades-list', 'credit-playbook']) {
    test(`an empty journal offers ways to begin instead of zeros (${view})`, async ({ page }) => {
        await openApp(page, databaseText([]))
        await page.locator(`.nav-item[data-view="${view}"]`).click()
        const start = page.getByRole('region', { name: 'No trades yet' })
        await expect(start.getByRole('button')).toHaveText(['Import broker file', 'Add a trade', 'Load database file'])
        await expect(page.locator(`.${view}-view`)).toBeHidden()
        expect(await problems(page, view)).toEqual([])
        await start.getByRole('button', { name: 'Add a trade' }).click()
        await expect(page.locator('.add-trade-view')).toBeVisible()
        await expect(start).toBeHidden()
    })
}
