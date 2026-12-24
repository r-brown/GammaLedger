// A page with the app open, made-up data, and a check that nothing went wrong behind the scenes.
import { expect, test as base, type Locator, type Page } from '@playwright/test'

export const DATABASE = 'GammaLedgerLocalDatabase'
export const RECOVERY = 'GammaLedgerLocalDatabaseRecovery'

/** Everything the app sent, or tried to send, to another computer. */
type Outside = string[]

export const test = base.extend<{ outside: Outside; expectedError: RegExp | null }>({
    /** The one kind of error a test causes on purpose. */
    expectedError: [null, { option: true }],
    outside: [async ({ page, baseURL, expectedError }, use) => {
        const outside: Outside = [], errors: string[] = []
        const own = new URL(baseURL!).origin
        await page.clock.setFixedTime(new Date('2026-12-23T12:00:00-05:00'))
        await page.route(url => url.origin !== own && url.protocol.startsWith('http'), route => {
            outside.push(route.request().url())
            return route.abort()
        })
        page.on('pageerror', error => errors.push(String(error)))
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
        await use(outside)
        expect(errors.filter(error => !expectedError?.test(error)), 'errors in the console').toEqual([])
    }, { auto: true }]
})
export { expect }

/** One made-up put sold for 2.00 on 2 November, strike 50, 1.00 in fees. */
export const soldPut = (id = 'T1', ticker = 'XYZ') => ({
    id, ticker, strategy: 'Cash-Secured Put',
    legs: [{ id: `${id}-L1`, orderType: 'STO', type: 'PUT', quantity: 1, multiplier: 100, strike: 50, premium: 2, fees: 1, executionDate: '2026-11-02', expirationDate: '2027-02-19' }]
})
export const databaseText = (trades: unknown[]) => JSON.stringify({ version: '2.5', exportDate: '2026-12-01T00:00:00.000Z', trades })

/** Opens the app. `stored` is what the browser has kept from an earlier visit. */
export async function openApp(page: Page, stored?: string) {
    await page.addInitScript(([key, text]) => {
        // Only on the first load, so that a reload shows what the app itself saved.
        if (sessionStorage.getItem('prepared')) return
        sessionStorage.setItem('prepared', 'yes')
        localStorage.setItem('GammaLedgerDisclaimerAcceptedAt', '2026-12-01T00:00:00.000Z')
        if (text) localStorage.setItem(key!, text)
    }, [DATABASE, stored] as const)
    await page.goto('./')
    await ready(page)
}

/** The page of the address is there; the charts of the dashboard follow a moment later. */
export async function ready(page: Page) {
    await expect(page.locator('.nav-item[aria-current="page"]')).toBeAttached()
    await page.waitForTimeout(500)
}

export const show = (page: Page, view: string) => page.locator(`.nav-item[data-view="${view}"]`).click()
/** Picks an entry of the menu behind the file name. */
export async function chooseFromFileMenu(page: Page, name: 'Load Database' | 'New Database') {
    await page.locator('#file-menu-btn').click()
    await page.getByRole('button', { name }).click()
}
/** The visible cells of one table column, from top to bottom. */
export const cells = (page: Page, column: string) => page.locator(`.ag-row .ag-cell[col-id="${column}"]:visible`)
/** The figure under a heading at the top of the dashboard. */
export const headline = (page: Page, label: string) => page.locator('.headline-cell', { hasText: label }).locator('.headline-value')

export async function choose(page: Page, input: string, name: string, content: string) {
    await page.locator(input).setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
}

export async function fillLeg(leg: Locator, values: Record<string, string>) {
    for (const [name, value] of Object.entries(values)) {
        if (name === 'orderType') {
            await leg.getByRole('button', { name: value[0] === 'B' ? 'Buy' : 'Sell', exact: true }).click()
            await leg.getByRole('button', { name: value[2] === 'O' ? 'Open' : 'Close', exact: true }).click()
            continue
        }
        const field = leg.locator(`[data-leg-field="${name}"]`)
        if (await field.evaluate(element => element.tagName === 'SELECT')) await field.selectOption(value)
        else await field.fill(value)
    }
}
