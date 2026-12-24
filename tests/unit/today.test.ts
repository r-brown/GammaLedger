// @vitest-environment jsdom
// "Today" is the day on the user's own calendar. In UTC it is already tomorrow on an American
// evening, and still yesterday early in the morning in Asia.
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClosingLegFromRow } from '../../src/trades/leg-form'
import { addToWatchlist } from '../../src/ui/watchlist'
import { gatherCoachContext } from '../../src/ai/coach-context'
import { createApp } from './helpers/app'

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe.each([
    ['8:30 PM in New York', 'America/New_York', '2026-12-24T01:30:00Z', '2026-12-23'],
    ['7 AM in Tokyo', 'Asia/Tokyo', '2026-12-23T22:00:00Z', '2026-12-24']
])('at %s', (_name, zone, now, day) => {
    beforeEach(() => {
        vi.stubEnv('TZ', zone)
        vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
    })

    it('a closing leg is dated today', () => {
        const row = document.createElement('div')
        row.innerHTML = '<input data-leg-field="quantity" value="2"><input data-leg-field="strike" value="50">'
        const addLegFormRow = vi.fn(() => null)
        createClosingLegFromRow.call({ addLegFormRow, showNotification: vi.fn() } as never, row)
        expect(addLegFormRow).toHaveBeenCalledWith(expect.objectContaining({ orderType: 'STC', executionDate: day }), { autoFee: true })
    })

    it('a ticker is added to the watchlist today', () => {
        const app = Object.assign(createApp(), { saveToStorage: vi.fn(), renderWatchlistView: vi.fn(), currentDate: new Date() })
        addToWatchlist.call(app as never, 'XYZ')
        expect(app.watchlist).toMatchObject([{ ticker: 'XYZ', addedDate: day }])
    })

    it('the data for MCP clients is as of today', () => {
        const app = Object.assign(createApp(), { currentDate: new Date() })
        expect(app.buildMCPContext()).toMatchObject({ asOfDate: day })
    })
    it('the AI Coach is told the figures are as of today', () => {
        const app = Object.assign(createApp(), { currentDate: new Date() })
        expect(JSON.parse(gatherCoachContext.call(app as never))).toMatchObject({ asOf: day })
    })
})

it('no other code takes today from the UTC clock', () => {
    const src = fileURLToPath(import.meta.resolve('../../src/index.ts')).replace(/index\.ts$/, '')
    const utcToday = /(currentDate|new Date\(\)|nowDate\(this\)|\bnow|Date\.now\(\).*|getTime\(\) [+-].*)\)*\.toISOString\(\)\.slice\(0, 10\)/
    const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter(name => name.endsWith('.ts'))
        .flatMap(name => readFileSync(src + name, 'utf8').split('\n')
            .flatMap((line, index) => utcToday.test(line) ? [`${name}:${index + 1}`] : []))
    expect(found).toEqual([])
})
