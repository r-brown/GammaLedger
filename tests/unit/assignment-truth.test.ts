// Put trades whose result is known: the market price decides which puts are assigned, and all shares
// are sold at the end, so the result is the premiums plus the sales minus the strikes that were paid.
// The journal may say that it does not know a price, but it must never show a wrong result without that.
import { expect, it } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares, trade } from './helpers/legs'
import type { NormalizedLeg } from '../../src/types/leg'

const app = createContext({ now: '2026-12-29T18:00:00Z' })
const SOLD = '2026-12-01', LAST = '2026-12-24', SALE = 27.3, PREMIUM = 60
/** An inferred price is rounded to 4 decimals, which is up to 2 cents for 400 shares. */
const ROUNDING = 0.03
/** Each expiration, and the next trading day, when a broker may book the shares. */
const EXPIRATIONS = [['2026-12-16', '2026-12-17'], ['2026-12-18', '2026-12-21']]
/** How a broker records a put that ended: not at all, closed at $0, or closed at $0 and marked as assigned. */
type Style = 'none' | 'zero' | 'flag'
interface Known { legs: NormalizedLeg[]; result: number }

function random(seed: number) {
    let state = seed
    const below = (n: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * n) }
    return { below, pick: <T>(from: readonly T[]): T => from[below(from.length)] }
}

function knownTrade({ below, pick }: ReturnType<typeof random>, style: Style, priced: boolean): Known {
    const legs: NormalizedLeg[] = []
    const flag = style === 'flag' ? { isAssignment: true } : {}
    let result = 0, held = 0
    const sell = (strike: number, expiration: string) => { legs.push(leg('STO', 'PUT', strike, 0.6, 1, expiration, SOLD)); result += PREMIUM }
    const receive = (strike: number, day: string, quantity = 100) => {
        legs.push(shares('BTO', priced ? strike : 0, quantity, day, flag)); result -= strike * quantity; held += quantity
    }
    for (const [expiration, nextDay] of EXPIRATIONS) {
        const market = pick([21, 23.5, 26, 29])
        for (let count = below(3); count > 0; count--) {
            const strike = pick([22, 25, 28]), isAssigned = strike > market
            sell(strike, expiration)
            if (style !== 'none') legs.push(leg('BTC', 'PUT', strike, 0, 1, expiration, expiration, isAssigned ? flag : {}))
            if (isAssigned) receive(strike, pick([expiration, nextDay]))
        }
    }
    // Puts with time left: none, one that expires worthless, one assigned early, or two booked at their average.
    // Next to a $0 close of Friday, the legs show that Monday's shares are from another put only when
    // Friday had its own purchase. Without one they are read as Friday's (see community-history.test.ts).
    const early = legs.some(({ type, executionDate }) => type === 'STOCK' && executionDate === '2026-12-18') ? '2026-12-21' : '2026-12-23'
    const later = below(4)
    if (later === 1) sell(18, LAST)
    if (later === 2) { sell(30, LAST); receive(30, early) }
    if (later === 3 && priced) { sell(30, LAST); sell(27, LAST); receive(28.5, early, 200) }
    if (held) legs.push(shares('STC', SALE, held, LAST))
    return { legs, result: result + held * SALE }
}

function measure(style: Style, priced: boolean) {
    const source = random(7), total = 1000
    let right = 0
    const silent: string[] = []
    for (let count = 0; count < total; count++) {
        const { legs, result } = knownTrade(source, style, priced)
        const enriched = app.enrichTradeData(trade('Wheel', legs))
        const { realizedTotal } = app.summarizeLegRealization(enriched)
        if (Math.abs(realizedTotal - result) < ROUNDING) right++
        else if (!enriched.unpricedShareLegs) {
            silent.push(`${realizedTotal} instead of ${result.toFixed(2)}: ${legs.map(({ orderType, type, strike, premium, executionDate }) => `${orderType} ${type} ${strike ?? premium} ${executionDate}`).join(', ')}`)
        }
    }
    return { share: right / total, silent }
}

it.each<Style>(['none', 'zero', 'flag'])('shares with a price: the result is right for every trade (closing style "%s")', style => {
    expect(measure(style, true)).toEqual({ share: 1, silent: [] })
})
// The least share of right results guards against giving up too often.
it.each<[Style, number]>([['none', 0.5], ['zero', 0.9], ['flag', 0.95]])('shares without a price: a wrong result always has a warning (closing style "%s")', (style, least) => {
    const { share, silent } = measure(style, false)
    expect(silent).toEqual([])
    expect(share).toBeGreaterThanOrEqual(least)
})
