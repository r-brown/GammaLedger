// @vitest-environment jsdom
// What a shared trade or idea holds, and above all what it does not.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShareFields } from '../../src/core/schema'
import { createIdeaItem } from '../../src/community/idea-item'
import { discordText, escapeLines, MESSAGE_LIMIT } from '../../src/community/discord-text'
import { createItemCanvas, MAX_IMAGE_STEPS } from '../../src/ui/community/item-image'
import type { SharedItem, SharedTrade } from '../../src/community/shared-item'
import { cleanText } from '../../src/community/text'
import { createTradeItem, DEFAULT_SHARE_FIELDS, type TradeWords } from '../../src/community/trade-item'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'

const ALL: ShareFields = { contract: true, strikes: true, prices: true, dates: true, returnPct: true, profit: true, quantity: true, fees: true }
const NONE: ShareFields = { contract: false, strikes: false, prices: false, dates: false, returnPct: false, profit: false, quantity: false, fees: false }

let drawn: string[]
beforeEach(() => {
    drawn = []
    const canvas = new Proxy({} as Record<string, unknown>, {
        get: (target, name) => name === 'measureText' ? (text: string) => ({ width: text.length * 14 })
            : name === 'fillText' ? (text: string) => { drawn.push(text) }
                : target[name as string] ?? (() => {}),
        set: (target, name, value) => { target[name as string] = value; return true }
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as never)
})

const NOW = '2026-12-22T18:00:00Z'
function share(raw: Record<string, unknown>, fields: ShareFields = DEFAULT_SHARE_FIELDS, words: TradeWords = {}) {
    const app = createContext({ now: NOW })
    return createTradeItem.call(app as never, app.enrichTradeData(raw), fields, words)
}
const shareTrade = (...args: Parameters<typeof share>) => share(...args) as SharedTrade
/** Everything that leaves the app for an item, in one text. */
function everything(item: SharedItem): string {
    drawn = []
    createItemCanvas(item)
    return [JSON.stringify(item), discordText(item).text, ...drawn].join('\n')
}

// Sold 2 puts at 0.62, bought back at 0.20, 1.50 in fees each way: 124 - 40 - 3 = 81.
// Most at risk: 2 × 2500 - 124 + 1.5 = 4877.50, or without the fee 4876; the app decides, so only the sign is checked here.
const closed = () => trade('Cash-Secured Put', [
    leg('STO', 'PUT', 25, 0.62, 2, '2026-01-16', '2025-12-01', { fees: 1.5 }),
    leg('BTC', 'PUT', 25, 0.2, 2, '2026-01-16', '2025-12-19', { fees: 1.5 })
], { ticker: 'SOFI', notes: 'secret note', exitReason: 'secret reason', importBatchId: 'batch-secret' })
const open = () => trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62, 2)], { ticker: 'SOFI' })
// 1 of 2 contracts bought back: (0.62 - 0.20) × 100 = 42 realized.
const partly = () => trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62, 2), leg('BTC', 'PUT', 25, 0.2, 1, undefined, '2026-12-10')])
const rolled = () => trade('Cash-Secured Put', [
    leg('STO', 'PUT', 25, 0.62), leg('BTC', 'PUT', 25, 0.2, 1, undefined, '2026-12-10'), leg('STO', 'PUT', 24, 0.71, 1, '2027-03-19', '2026-12-10')
])
const assigned = () => trade('Wheel', [leg('STO', 'PUT', 25, 0.62, 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')])
const paid = () => trade('Long Stock', [shares('BTO', 40, 100), shares('STC', 41, 100, '2026-12-15')], { dividends: [{ date: '2026-12-10', amount: 33 }] })
const unlimited = () => trade('Short Call', [leg('STO', 'CALL', 25, 0.62), leg('BTC', 'CALL', 25, 0.2, 1, undefined, '2026-12-10')])

describe('a shared trade', () => {
    it('shows a closed trade with its result, without dollars, contracts and fees', () => {
        const item = shareTrade(closed())
        expect(item).toMatchObject({ kind: 'trade', ticker: 'SOFI', strategy: 'Cash-Secured Put', state: 'Closed', daysHeld: 18 })
        expect(item.steps).toEqual([
            { what: 'Opened', date: '2025-12-01', legs: [{ action: 'Sold', type: 'put', strike: 25, expiration: '2026-01-16', price: 0.62 }] },
            { what: 'Closed', date: '2025-12-19', legs: [{ action: 'Bought back', type: 'put', strike: 25, expiration: '2026-01-16', price: 0.2 }] }
        ])
        expect(item.returnPct).toBeGreaterThan(1.6)
        expect(item.returnPct).toBeLessThan(1.7)
        for (const field of ['profit', 'fees', 'comment', 'withDividends']) expect(item).not.toHaveProperty(field)
    })

    it('adds dollars, contracts and fees when they are chosen', () => {
        const item = shareTrade(closed(), ALL)
        expect(item).toMatchObject({ profit: { amount: 81, soFar: false }, fees: 3 })
        expect(item.steps[0].legs[0].quantity).toBe(2)
        expect(discordText(item).text).toContain('Profit or loss: **+$81.00**')
        expect(discordText(item).text).toContain('Sold 2 × 25P 16 Jan 2026 at 0.62')
    })

    // The dates are 2025 and the figures distinct, so each trace can come from one field only.
    const TRACES: Record<keyof ShareFields, RegExp> = {
        contract: /SOFI|Cash-Secured/, strikes: /25P|2026|"strike"|"expiration"/, prices: /0\.62|0\.20?\b|"price"/,
        dates: /2025|"date"|18 days|daysHeld/, returnPct: /%|returnPct|Return on/, profit: /\$81|81\.00|"profit"|Profit or loss/,
        quantity: /2 ×|"quantity"/, fees: /Fees|"fees"|\$3\.00/
    }
    it.each(Object.keys(TRACES) as (keyof ShareFields)[])('leaves no trace of %s when only that is switched off', field => {
        expect(everything(shareTrade(closed(), ALL))).toMatch(TRACES[field])
        expect(everything(shareTrade(closed(), { ...ALL, [field]: false }))).not.toMatch(TRACES[field])
    })

    const TRADES = { closed, open, partly, rolled, assigned, paid, unlimited }
    it.each(Object.entries(TRADES))('holds no figure at all of a trade (%s) with everything switched off', (_name, make) => {
        const item = shareTrade(make(), NONE)
        expect(JSON.stringify({ ...item, version: 0 }).replace('"version":0', '')).not.toMatch(/\d/)
    })
    it.each(Object.entries(TRADES))('never holds notes, ids or import details (%s)', (_name, make) => {
        const text = everything(shareTrade({ ...make(), id: 'id-secret', notes: 'note-secret', importBatchId: 'b-secret' }, ALL))
        expect(text).not.toMatch(/secret|"id"|\bL\d/)
    })

    it('shows no result while a trade is open', () => {
        const item = shareTrade(open(), ALL)
        expect(item).toMatchObject({ state: 'Open', daysHeld: 21 })
        expect(item).not.toHaveProperty('returnPct')
        expect(item).not.toHaveProperty('profit')
    })

    it('says "Realized so far" for a partly closed trade, and shows no return', () => {
        const item = shareTrade(partly(), ALL)
        expect(item).toMatchObject({ state: 'Partly closed', profit: { amount: 42, soFar: true } })
        expect(item).not.toHaveProperty('returnPct')
        expect(discordText(item).text).toContain('Realized so far: **+$42.00**')
    })

    it('shows a roll as one step', () => {
        const item = shareTrade(rolled())
        expect(item.state).toBe('Open')
        expect(item.steps[1]).toMatchObject({ what: 'Rolled', legs: [{ action: 'Bought back', strike: 25 }, { action: 'Sold', strike: 24 }] })
    })

    it('shows an assignment, and hides the share price together with the strike it equals', () => {
        const item = shareTrade(assigned())
        expect(item.state).toBe('Assigned')
        expect(item.steps[1]).toEqual({ what: 'Assigned', date: '2026-12-18', legs: [{ action: 'Bought', type: 'shares', price: 25 }] })
        expect(shareTrade(assigned(), { ...DEFAULT_SHARE_FIELDS, strikes: false }).steps[1].legs).toEqual([{ action: 'Bought', type: 'shares' }])
    })

    it('shows shares that were called away', () => {
        const item = shareTrade(trade('Covered Call', [
            shares('BTO', 24, 100), leg('STO', 'CALL', 25, 0.5, 1, '2026-12-18'), shares('STC', 25, 100, '2026-12-18')
        ]))
        expect(item.steps.at(-1)).toMatchObject({ what: 'Called away', legs: [{ action: 'Sold', type: 'shares', price: 25 }] })
    })

    it('names contracts an import booked as assigned', () => {
        const flagged = { isAssignment: true }
        const put = shareTrade(trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62), leg('BTC', 'PUT', 25, 0, 1, undefined, '2026-12-18', flagged)]))
        expect(put.steps[1]).toMatchObject({ what: 'Assigned', legs: [{ action: 'Assigned', strike: 25 }] })
        const call = shareTrade(trade('Short Call', [leg('STO', 'CALL', 25, 0.62), leg('BTC', 'CALL', 25, 0, 1, undefined, '2026-12-18', flagged)]))
        expect(call.steps[1]).toMatchObject({ what: 'Called away', legs: [{ action: 'Called away', strike: 25 }] })
    })

    it('names dividends in a result that includes them', () => {
        // Shares: 100 × (41 - 40) = 100, plus 33 in dividends.
        const item = shareTrade(paid(), ALL)
        expect(item).toMatchObject({ profit: { amount: 133, dividends: 33 }, withDividends: true })
        expect(discordText(item).text).toContain('Dividends: **+$33.00, included**')
        const text = discordText(shareTrade(paid())).text
        expect(text).toContain('Dividends: **included**')
        expect(text).not.toContain('$33')
    })

    it('writes unlimited risk as a word and shows no return on it', () => {
        const item = shareTrade(unlimited(), ALL)
        expect(item).toMatchObject({ unlimitedRisk: true })
        expect(item).not.toHaveProperty('returnPct')
        expect(everything(item)).toContain('Maximum risk: **Unlimited**')
        expect(everything(item)).not.toMatch(/Infinity|∞|null/)
    })

    it('ends an expired trade with a step', () => {
        const item = shareTrade(trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62, 1, '2026-12-11')]))
        expect(item.state).toBe('Expired')
        expect(item.steps.at(-1)).toMatchObject({ what: 'Expired', legs: [{ action: 'Expired', type: 'put', strike: 25, expiration: '2026-12-11' }] })
    })

    it('merges fills of one contract, so that their number does not show', () => {
        // (1 × 0.60 + 3 × 0.64) ÷ 4 = 0.63
        const fills = trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.6, 1), leg('STO', 'PUT', 25, 0.64, 3)])
        expect(shareTrade(fills).steps[0].legs).toEqual([{ action: 'Sold', type: 'put', strike: 25, expiration: '2027-02-19', price: 0.63 }])
        expect(shareTrade(fills, ALL).steps[0].legs[0].quantity).toBe(4)
        const spread = trade('Strangle', [leg('STO', 'PUT', 25, 0.6), leg('STO', 'PUT', 24, 0.6)])
        expect(shareTrade(spread, NONE).steps[0].legs).toHaveLength(1)
    })

    it('takes the comment, or a question that must not be empty', () => {
        expect(share(open(), NONE, { comment: ' Patience\r\npays ' })).toMatchObject({ kind: 'trade', comment: 'Patience\npays' })
        expect(share(open(), NONE, { question: 'Roll or take assignment?' })).toMatchObject({ kind: 'question', question: 'Roll or take assignment?' })
        expect(share(open(), NONE, { question: '  ' })).toBeNull()
    })
})

describe('a message', () => {
    it('cannot be formatted by, or mention anybody through, what a person typed', () => {
        const text = escapeLines('@everyone <@123> **bold** [x](https://evil.test) `code` ||spoiler||\n# big\n- list\n1. one\n> quote')
        expect(text).not.toMatch(/@everyone|@123/)
        expect(text).not.toMatch(/(?<!\\)[*`|[\]()<>#]/)
        expect(text).toContain('\n\\- list\n1\\. one')
    })

    it('leaves a web address working, but nothing hidden in it', () => {
        expect(escapeLines('see https://example.com/a_b_c#d')).toBe('see https://example.com/a_b_c#d')
        expect(escapeLines('https://x.test/@everyone')).not.toContain('@everyone')
        expect(escapeLines('https://x.test/**b**')).toBe('https://x.test/\\*\\*b\\*\\*')
    })

    it('says where it comes from', () => {
        expect(discordText(shareTrade(open())).text).toMatch(/Shared via GammaLedger\.com\. Self-reported, not advice\.$/)
    })

    it('stays within the limit for a long wheel, and says what is missing', () => {
        const legs = Array.from({ length: 60 }, (_, index) => {
            const day = new Date(Date.UTC(2026, 5, 1 + index * 2)).toISOString().slice(0, 10)
            return leg(index % 2 ? 'BTC' : 'STO', 'PUT', 25 + index, 1, 1, '2027-02-19', day)
        })
        const item = shareTrade(trade('Wheel', legs), DEFAULT_SHARE_FIELDS, { comment: '*'.repeat(500) })
        const { text, stepsLeftOut } = discordText(item)
        expect(text.length).toBeLessThanOrEqual(MESSAGE_LIMIT)
        expect(stepsLeftOut).toBeGreaterThan(0)
        expect(text).toContain(`… ${stepsLeftOut} steps left out`)
        expect(text).toContain('1 Jun 2026')
        drawn = []
        createItemCanvas(item)
        expect(drawn).toContain(`… ${60 - MAX_IMAGE_STEPS} steps left out`)
    })

    it('shortens a step with very many legs', () => {
        const legs = Array.from({ length: 11 }, (_, index) => leg('STO', 'PUT', 20 + index, 1))
        expect(discordText(shareTrade(trade('Custom', legs))).text).toContain('… and 3 more')
    })
})

describe('typed text', () => {
    it('loses invisible and direction-changing characters, and never half an emoji', () => {
        expect(cleanText('a\u202Eb\u200Bc\u0000d', 10)).toBe('abcd')
        expect(cleanText('ab😀', 3)).toBe('ab')
        expect(cleanText(undefined, 3)).toBe('')
    })
})

describe('a shared idea', () => {
    const form = { view: 'bullish' as const, setup: 'Sell a put', targetPrice: 25, targetDirection: 'down' as const, thesis: 'Growing' }
    it('needs a view and a thesis', () => {
        expect(createIdeaItem({ ticker: 'SOFI' }, { ...form, thesis: ' ' })).toBeNull()
        expect(createIdeaItem({ ticker: 'SOFI' }, { ...form, view: null })).toBeNull()
    })
    it('holds only what the form says, not the entry', () => {
        const entry = { ticker: 'SOFI', notes: 'secret', rating: 5, tags: ['secret'], addedDate: '2026-01-01' }
        expect(createIdeaItem(entry, form)).toEqual({
            kind: 'idea', version: 1, ticker: 'SOFI', view: 'bullish', setup: 'Sell a put', target: { price: 25, direction: 'down' }, thesis: 'Growing'
        })
        expect(createIdeaItem(entry, { ...form, setup: '', targetPrice: null })).toEqual({ kind: 'idea', version: 1, ticker: 'SOFI', view: 'bullish', thesis: 'Growing' })
    })
    it('is drawn without its link', () => {
        createItemCanvas(createIdeaItem({ ticker: 'SOFI' }, form)!)
        expect(drawn).toEqual(expect.arrayContaining(['SOFI · Bullish', 'drops to $25.00', 'Growing']))
        expect(drawn.join()).not.toContain('http')
    })
})
