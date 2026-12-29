// Dividend entries grouped into payments, the shares of a day and the cost per share.
import { describe, expect, it } from 'vitest'
import { costPerShare, dividendPayments, entriesOfRow, perShareOf, rowOf, shareCostPercent, sharesOn } from '../../src/trades/dividend-rows'

const stock = (orderType: string, executionDate: string) => ({ type: 'STOCK', orderType, quantity: 100, multiplier: 1, executionDate })
const long = [stock('BTO', '2026-03-20'), stock('STC', '2026-12-10')]
const e = (date: string, amount: number, note?: string) => ({ date, amount, ...(note ? { note } : {}) })

describe('shares of a day', () => {
    it('counts the shares held on it', () => {
        expect(['2026-03-19', '2026-03-20', '2026-12-10'].map(day => sharesOn(long, day))).toEqual([0, 100, 0])
    })
    it('counts short shares negative, and contracts not at all', () => {
        const legs = [stock('STO', '2026-03-20'), { ...stock('BTO', '2026-03-20'), type: 'CALL' }]
        expect(sharesOn(legs, '2026-04-01')).toBe(-100)
        expect(sharesOn([...legs, stock('BTC', '2026-05-01')], '2026-05-01')).toBe(0)
    })
    it('leaves out legs without a date, and reads form text', () => {
        expect(sharesOn([stock('BTO', ''), { ...stock('BTO', '2026-03-20'), quantity: '50', multiplier: '' }], '2026-04-01')).toBe(50)
        expect([sharesOn(undefined, '2026-04-01'), sharesOn([null, { type: 'STOCK' }], '2026-04-01'), sharesOn(long, '')]).toEqual([0, 0, 0])
    })
    it('keeps fractions of a share, without floating-point noise', () => {
        const part = (orderType: string, quantity: number) => ({ ...stock(orderType, '2026-03-20'), quantity })
        expect(sharesOn([part('BTO', 1.5)], '2026-04-01')).toBe(1.5)
        expect(sharesOn([part('BTO', 0.1), part('BTO', 0.2)], '2026-04-01')).toBe(0.3)
        expect(sharesOn([part('BTO', 0.1), part('BTO', 0.2), part('STC', 0.3)], '2026-04-01')).toBe(0)
    })
})

describe('payments', () => {
    it('keeps two dividends of a date apart and pairs the tax with the first', () => {
        const [a, b] = dividendPayments([e('2026-06-01', 24), e('2026-06-01', 50, 'Special'), e('2026-06-01', -3.6, 'Tax')], long)
        expect([a.gross?.amount, a.tax?.amount, b.gross?.amount, b.tax]).toEqual([24, -3.6, 50, undefined])
    })
    it('keeps the dates apart and in order', () => {
        const payments = dividendPayments([e('2026-06-01', 24), e('2026-09-01', -3.6)], long)
        expect(payments.map(payment => payment.date)).toEqual(['2026-06-01', '2026-09-01'])
    })
    it('reads a lone minus as tax, or as a dividend paid on short shares', () => {
        expect(dividendPayments([e('2026-06-01', -5)], long)[0].tax?.amount).toBe(-5)
        expect(dividendPayments([e('2026-06-01', -5)], [stock('STO', '2026-03-20')])[0].gross?.amount).toBe(-5)
    })
    it('reads a lone minus as paid on short shares that were covered before the payment', () => {
        const covered = [stock('STO', '2026-06-01'), stock('BTC', '2026-06-12')]
        expect(dividendPayments([e('2026-06-20', -24)], covered)).toEqual([{ date: '2026-06-20', gross: e('2026-06-20', -24) }])
    })
    it('reads a lone minus as tax once long shares followed the short ones, sold or not', () => {
        const legs = [stock('STO', '2026-01-05'), stock('BTC', '2026-02-05'), ...long]
        expect(dividendPayments([e('2026-06-20', -5), e('2026-12-20', -6)], legs).map(({ tax }) => tax?.amount)).toEqual([-5, -6])
    })
    it('reads a lone minus as tax when no shares are known', () => {
        expect(dividendPayments([e('2026-06-20', -5)], undefined)[0].tax?.amount).toBe(-5)
    })
})

describe('a form row', () => {
    const payment = { date: '2026-06-01', gross: e('2026-06-01', 24, 'Q2'), tax: e('2026-06-01', -3.6, 'NRA') }

    it('shows tax without its minus and the note of the gross entry', () => {
        expect(rowOf(payment)).toEqual({ date: '2026-06-01', gross: '24', tax: '3.6', note: 'Q2' })
        expect(rowOf({ date: '2026-06-01', tax: e('2026-06-01', -3.6, 'NRA') })).toEqual({ date: '2026-06-01', gross: '', tax: '3.6', note: 'NRA' })
    })
    it('saves an untouched row as it was, notes included', () => {
        expect(entriesOfRow(rowOf(payment), payment)).toEqual([payment.gross, payment.tax])
    })
    it('keeps the notes of both entries when only an amount changes', () => {
        expect(entriesOfRow({ ...rowOf(payment), gross: '25' }, payment)).toEqual([e('2026-06-01', 25, 'Q2'), e('2026-06-01', -3.6, 'NRA')])
    })
    it('keeps the note of the tax, which the row does not show, when the shown one changes', () => {
        expect(entriesOfRow({ ...rowOf(payment), note: 'June' }, payment)).toEqual([e('2026-06-01', 24, 'June'), e('2026-06-01', -3.6, 'NRA')])
        expect(entriesOfRow({ ...rowOf(payment), note: '' }, payment)).toEqual([e('2026-06-01', 24), e('2026-06-01', -3.6, 'NRA')])
    })
    it('replaces the note of the tax when it is the one shown, or the same', () => {
        const shown = { date: '2026-06-01', gross: e('2026-06-01', 24), tax: e('2026-06-01', -3.6, 'NRA') }
        expect(entriesOfRow({ ...rowOf(shown), note: 'June' }, shown)).toEqual([e('2026-06-01', 24, 'June'), e('2026-06-01', -3.6)])
        const same = { date: '2026-06-01', gross: e('2026-06-01', 24, 'Q2'), tax: e('2026-06-01', -3.6, 'Q2') }
        expect(entriesOfRow({ ...rowOf(same), note: '' }, same)).toEqual([e('2026-06-01', 24), e('2026-06-01', -3.6)])
    })
    it('puts a new note on the gross entry, or on the tax when there is no gross', () => {
        expect(entriesOfRow({ date: '2026-06-01', gross: '24', tax: '3.6', note: 'June' })).toEqual([e('2026-06-01', 24, 'June'), e('2026-06-01', -3.6)])
        expect(entriesOfRow({ date: '2026-06-01', gross: '', tax: '3.6', note: 'June' })).toEqual([e('2026-06-01', -3.6, 'June')])
    })
    it('keeps the shown note on the tax when the gross is cleared', () => {
        expect(entriesOfRow({ ...rowOf(payment), gross: '' }, payment)).toEqual([e('2026-06-01', -3.6, 'Q2')])
    })
    it('keeps the shown note when the tax that carries it is cleared', () => {
        const noted = { date: '2026-06-01', gross: e('2026-06-01', 24), tax: e('2026-06-01', -3, 'NRA') }
        expect(entriesOfRow({ ...rowOf(noted), tax: '' }, noted)).toEqual([e('2026-06-01', 24, 'NRA')])
    })
    it('keeps the note when a lone amount moves from tax to gross', () => {
        const lone = { date: '2026-06-01', tax: e('2026-06-01', -24, 'Paid on short') }
        expect(entriesOfRow({ ...rowOf(lone), gross: '-24', tax: '' }, lone)).toEqual([e('2026-06-01', -24, 'Paid on short')])
    })
    it('takes a typed tax as a minus, with or without one', () => {
        for (const tax of ['3.9', '-3.9']) expect(entriesOfRow({ date: '2026-12-01', gross: '', tax, note: '' })).toEqual([e('2026-12-01', -3.9)])
    })
    it('gives no entry for zero, empty or unreadable amounts', () => {
        expect(entriesOfRow({ date: '2026-12-01', gross: '0', tax: '', note: 'x' })).toEqual([])
        expect(entriesOfRow({ date: '2026-12-01', gross: 'abc', tax: 'abc', note: '' })).toEqual([])
    })
})

describe('per share and cost', () => {
    const basis = { exactHeldShares: 100, longCallCost: 0, assignmentCostBasis: 5000, effectiveCostBasis: 4465.35 }

    it('gives per share only with shares', () => {
        expect([perShareOf(24, 100), perShareOf(-12, -100), perShareOf(24, 0), perShareOf(10, 3)]).toEqual([0.24, 0.12, null, 3.3333])
    })
    it('splits the cost per share so that the lines add up', () => {
        expect(costPerShare(basis, 62.9)).toEqual({ paid: 50, premium: 4.72, dividends: 0.63, effective: 44.65 })
    })
    it('has no cost per share without shares or with long calls', () => {
        expect(costPerShare({ ...basis, exactHeldShares: 0 }, 62.9)).toBeNull()
        expect(costPerShare({ ...basis, exactHeldShares: -100 }, 62.9)).toBeNull()
        expect(costPerShare({ ...basis, longCallCost: 800 }, 62.9)).toBeNull()
    })
    it('gives a percent only when every payment had the shares held now', () => {
        const held = [stock('BTO', '2026-03-20')]
        expect(shareCostPercent(basis, dividendPayments([e('2026-06-01', 62.9)], held), held, 62.9)).toBe(1.26)
        expect(shareCostPercent(basis, dividendPayments([e('2026-03-01', 62.9)], held), held, 62.9)).toBeNull()
        expect(shareCostPercent({ ...basis, exactHeldShares: 0 }, [], held, 62.9)).toBeNull()
        expect(shareCostPercent({ ...basis, assignmentCostBasis: 0 }, [], held, 62.9)).toBeNull()
    })
})
