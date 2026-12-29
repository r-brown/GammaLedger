// @vitest-environment jsdom
// Cases a review found: hidden fields that could be worked out, and trades described wrongly.
import { beforeEach, expect, it, vi } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'
import { createTradeItem, DEFAULT_SHARE_FIELDS } from '../../src/community/trade-item'
import { createIdeaItem } from '../../src/community/idea-item'
import { readIdea } from '../../src/community/idea-link'
import { discordText } from '../../src/community/discord-text'
import { shareTrade } from '../../src/ui/community/share-trade'
import { shareIdea } from '../../src/ui/community/share-idea'
import { addIdeaToWatchlist } from '../../src/ui/watchlist'
const app = createContext({ now: '2026-12-22T18:00:00Z' })
const text = (raw: Record<string, unknown>, fields = {}) =>
    discordText(createTradeItem.call(app as never, app.enrichTradeData(raw) as never, { ...DEFAULT_SHARE_FIELDS, ...fields })!).text
const call = (order: 'STO' | 'BTC', strike: number, price: number, exp: string, on: string) => leg(order, 'CALL', strike, price, 1, exp, on)
beforeEach(() => {
    localStorage.clear(); document.body.innerHTML = ''
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    const canvas = new Proxy({}, { get: (_t, n) => n === 'measureText' ? () => ({ width: 1 }) : () => {}, set: () => true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as never)
})
it('hidden strikes: the average of two assigned strikes is hidden too', () => {
    expect(text(trade('Wheel', [leg('STO', 'PUT', 25, 0.6, 1, '2026-12-18'), leg('STO', 'PUT', 24, 0.5, 1, '2026-12-18'),
        shares('BTO', 25, 100, '2026-12-18'), shares('BTO', 24, 100, '2026-12-18')]), { strikes: false })).not.toContain('24.50')
})
it('hidden expirations: the day a trade expired is hidden too', () => {
    expect(text(trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62, 1, '2026-12-11')]), { strikes: false })).not.toContain('11 Dec 2026')
})
it('contract count: warned about when profit, return and strike give it away', () => {
    localStorage.setItem('GammaLedgerShareFields', JSON.stringify({ ...DEFAULT_SHARE_FIELDS, profit: true, prices: false }))
    const t = app.enrichTradeData(trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.62, 2), leg('BTC', 'PUT', 25, 0.2, 2, undefined, '2026-12-10')]))
    app.trades = [t]; shareTrade.call(app as never, t)
    expect(document.querySelector('.share-item__notes')!.textContent).toContain('number of contracts')
})
it('unpriced shares: no profit or return is published', () => {
    const raw = trade('Long Stock', [shares('BTO', 0, 100), shares('STC', 41, 100, '2026-12-15')])
    expect(app.enrichTradeData(raw).unpricedShareLegs).toBeGreaterThan(0)
    expect(text(raw, { profit: true })).not.toMatch(/Profit or loss|Return on/)
})
const covered = () => trade('Covered Call', [shares('BTO', 24, 100, '2026-10-01'), call('STO', 27, 0.5, '2026-11-20', '2026-10-20'), call('STO', 28, 0.6, '2027-01-15', '2026-12-01')])
it('state: a full position is not "Partly closed" because an earlier call expired', () => { expect(text(covered())).not.toContain('Partly closed') })
it('state: a rolled and then half closed trade is "Partly closed"', () => {
    expect(text(trade('Cash-Secured Put', [leg('STO', 'PUT', 25, 0.6, 2), leg('BTC', 'PUT', 25, 0.2, 2, undefined, '2026-12-05'),
        leg('STO', 'PUT', 24, 0.7, 2, '2027-03-19', '2026-12-05'), leg('BTC', 'PUT', 24, 0.2, 1, '2027-03-19', '2026-12-15')]))).toContain('Partly closed')
})
it('state: bought shares are not "Assigned"', () => { expect(text(trade('Long Stock', [shares('BTO', 40, 100)]))).not.toContain('Assigned') })
it('called away: a call with a $0 closing leg', () => {
    expect(text(trade('Covered Call', [shares('BTO', 24, 100), call('STO', 25, 0.5, '2026-12-18', '2026-12-02'), call('BTC', 25, 0, '2026-12-18', '2026-12-18'), shares('STC', 25, 100, '2026-12-18')]))).toContain('Called away')
})
it('called away: an earlier market sale at the same price is an ordinary close', () => {
    const t = text(trade('Wheel', [shares('BTO', 24, 200, '2026-03-01'), shares('STC', 25, 100, '2026-03-20'), call('STO', 25, 0.5, '2026-12-18', '2026-12-02'), shares('STC', 25, 100, '2026-12-18')]))
    expect(t).not.toContain('Called away, 20 Mar 2026'); expect(t).toContain('Called away, 18 Dec 2026')
})
it('steps: a call that expired worthless is shown as expired', () => { expect(text(covered())).toContain('Expired') })
const watch = () => ({ currentDate: new Date('2026-12-22T18:00:00Z'), watchlist: [] as any[], showView() {}, saveToStorage() {}, markUnsavedChanges() {}, showNotification() {} })
it('a second idea without a thesis is not mistaken for the first one', () => {
    const a = watch(), idea = { kind: 'idea' as const, version: 1 as const, ticker: 'SOFI', view: 'bullish' as const }
    addIdeaToWatchlist.call(a as never, { ...idea, thesis: 'Theirs' }); addIdeaToWatchlist.call(a as never, idea)
    expect(a.watchlist[0].notes.match(/Shared idea/g)).toHaveLength(2)
})

const put = (order: 'STO' | 'BTC' | 'BTO' | 'STC', strike: number, price: number, on: string, quantity = 1, exp = '2027-02-19') => leg(order, 'PUT', strike, price, quantity, exp, on)
it('hidden strikes: an assignment averaged with a market purchase is hidden too', () => {
    const t = text(trade('Wheel', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18'), shares('BTO', 23, 100, '2026-12-18')]), { strikes: false })
    expect(t).toContain('Bought shares')
    expect(t).not.toMatch(/2[345]\.\d\d/)
})
it('hidden expirations: the days held do not give them away either', () => {
    const raw = trade('Cash-Secured Put', [put('STO', 25, 0.62, '2026-12-01', 1, '2026-12-11')])
    expect(text(raw, { strikes: false })).not.toContain('10 days')
    expect(text(raw)).toContain('held 10 days')
    expect(text(raw)).toContain('Expired, 11 Dec 2026')
})
it('unpriced shares: the window says why the result is missing', () => {
    const t = app.enrichTradeData(trade('Long Stock', [shares('BTO', 0, 100), shares('STC', 41, 100, '2026-12-15')]))
    app.trades = [t]; shareTrade.call(app as never, t)
    expect(document.querySelector('.share-item__notes')!.textContent).toContain('purchase price')
})
it.each([
    ['one side of a condor is closed', 'Partly closed', [put('STO', 25, 0.6, '2026-12-01'), call('STO', 30, 0.6, '2027-02-19', '2026-12-01'), put('BTC', 25, 0.1, '2026-12-10')]],
    ['one side of a strangle is rolled', 'Open', [put('STO', 25, 0.6, '2026-12-01'), call('STO', 30, 0.6, '2027-02-19', '2026-12-01'), put('BTC', 25, 0.1, '2026-12-10'), put('STO', 27, 0.6, '2026-12-10')]],
    ['a call is bought back while the shares stay', 'Open', [shares('BTO', 24, 100), call('STO', 27, 0.5, '2027-01-15', '2026-12-02'), call('BTC', 27, 0.1, '2027-01-15', '2026-12-10')]],
    ['half of the shares are sold', 'Partly closed', [shares('BTO', 24, 100), shares('STC', 25, 50, '2026-12-10'), call('STO', 27, 0.5, '2027-01-15', '2026-12-11')]],
    ['the same put is sold again', 'Open', [put('STO', 25, 0.6, '2026-12-01'), put('BTC', 25, 0.1, '2026-12-10'), put('STO', 25, 0.7, '2026-12-11')]],
    ['only one of two puts is sold again on the day they were closed', 'Partly closed', [put('STO', 25, 0.6, '2026-12-01', 2), put('BTC', 25, 0.1, '2026-12-10', 2), put('STO', 25, 0.7, '2026-12-10')]]
])('state: when %s, it is "%s"', (_what, state, legs) => {
    expect(text(trade('Custom', legs)).split('\n')[1]).toMatch(new RegExp(`^${state}`))
})
it('assigned: a put with a $0 closing leg, but not another put that ended for nothing that day', () => {
    const t = text(trade('Wheel', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), put('STO', 22, 0.2, '2026-12-01', 1, '2026-12-18'),
        put('BTC', 25, 0, '2026-12-18', 1, '2026-12-18'), put('BTC', 22, 0, '2026-12-18', 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')]))
    expect(t).toContain('Assigned 25P')
    expect(t).toContain('Bought back 22P 18 Dec 2026 at 0.00')
})
it('expired: every contract is named, and a settled, assigned or live one is not', () => {
    const t = text(covered())
    expect(t).toContain('__Expired, 20 Nov 2026__\nExpired 27C 20 Nov 2026')
    expect(t.match(/__Expired/g)).toHaveLength(1)
    expect(t.indexOf('__Expired')).toBeLessThan(t.indexOf('Sold 28C'))
    expect(text(covered(), { strikes: false })).toContain('__Expired__\nExpired call')
    expect(text(trade('Wheel', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')]))).not.toContain('Expired')
    const settled = { ...leg('BTC', 'CASH' as never, 25, 1, 1, '', '2026-12-18') }
    expect(text(trade('Index Put', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), settled]))).not.toContain('Expired')
})
it('expired: a spread shows both legs, and the count only when it is chosen', () => {
    const spread = trade('Bull Put Spread', [put('STO', 25, 0.6, '2026-12-01', 3, '2026-12-11'), put('BTO', 24, 0.3, '2026-12-01', 3, '2026-12-11')])
    expect(text(spread)).toContain('Expired 25P 11 Dec 2026\nExpired 24P 11 Dec 2026')
    expect(text(spread, { quantity: true })).toContain('Expired 3 × 25P')
})
it('an identical idea is still added only once, also between other notes', () => {
    const a = watch(), idea = { kind: 'idea' as const, version: 1 as const, ticker: 'SOFI', view: 'bullish' as const }
    addIdeaToWatchlist.call(a as never, idea)
    a.watchlist[0].notes += '\n\nMy own words'
    addIdeaToWatchlist.call(a as never, idea)
    expect(a.watchlist[0].notes.match(/Shared idea/g)).toHaveLength(1)
})
it.each(['^SPX', 'ABCDEFGHIJK'])('an idea for %s is shared without a link that could not be opened', ticker => {
    const a = watch(); a.watchlist.push({ ticker, notes: 'Because', rating: null, addedDate: '' })
    shareIdea.call(a as never, ticker)
    const view = document.querySelector('select')!
    view.value = 'neutral'; view.dispatchEvent(new Event('input', { bubbles: true }))
    expect(document.querySelector('.share-item__text')!.textContent).not.toContain('Open in GammaLedger')
    const notes = document.querySelector('.share-item__notes')!.textContent
    expect(notes).toContain('without a link')
    expect(notes).not.toContain('cannot be recalled')
})
it('a ticker in small letters from a journal file still makes a link', () => {
    const item = createIdeaItem({ ticker: ' sofi ' }, { view: 'neutral', setup: '', targetPrice: null, targetDirection: 'up', thesis: 'x' })!
    expect(readIdea(discordText(item).text.split('?d=')[1])).toMatchObject({ ok: true, idea: { ticker: 'SOFI' } })
})

it.each([
    ['an assignment', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')], 'Assigned'],
    ['shares called away', [shares('BTO', 24, 100), call('STO', 25, 0.5, '2026-12-18', '2026-12-02'), shares('STC', 25, 100, '2026-12-18')], 'Called away'],
    ['a buyback on the last day', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), put('BTC', 25, 0.1, '2026-12-18', 1, '2026-12-18')], 'Closed']
])('hidden expirations: the day of %s is hidden too', (_what, legs, heading) => {
    const hidden = text(trade('Wheel', legs), { strikes: false })
    expect(hidden).toContain(`__${heading}__`)
    expect(hidden).not.toContain('18 Dec 2026')
    expect(hidden).not.toContain('held')
    expect(text(trade('Wheel', legs))).toContain(`__${heading}, 18 Dec 2026__`)
})
it('hidden expirations: a close on another day keeps its date', () => {
    expect(text(trade('Cash-Secured Put', [put('STO', 25, 0.6, '2026-12-01'), put('BTC', 25, 0.1, '2026-12-10')]), { strikes: false }))
        .toMatch(/held 9 days[^]*Closed, 10 Dec 2026/)
})
it('state: a short call that ended against a longer call leaves the position open', () => {
    expect(text(trade('PMCC', [leg('BTO', 'CALL', 20, 6, 1, '2027-12-17', '2026-10-01'), call('STO', 27, 0.5, '2026-11-20', '2026-10-20')])).split('\n')[1]).toMatch(/^Open/)
})
it('state: an assigned put whose shares are kept is still "Assigned"', () => {
    expect(text(trade('Wheel', [put('STO', 25, 0.6, '2026-12-01', 1, '2026-12-18'), shares('BTO', 25, 100, '2026-12-18')])).split('\n')[1]).toMatch(/^Assigned/)
})
it('expired: a status set by hand still ends the steps', () => {
    expect(text({ ...trade('Cash-Secured Put', [put('STO', 25, 0.6, '2026-12-01')]), statusOverride: 'Expired', closedDate: '2026-12-20' })).toContain('__Expired')
})
