// One dividend, tax or list written in thousands of layouts. The parser may fail to read one, but it
// must say so: a wrong result without a warning is the only failure. The plain layouts must be right.
import { describe, expect, it } from 'vitest'
import { parsePastedDividends } from '../../src/trades/dividend-paste'

type Payment = [date: string, amount: number]
const orders = <T>(items: T[]): T[][] => items.length < 2 ? [items]
    : items.flatMap((item, index) => orders(items.filter((_, other) => other !== index)).map(rest => [item, ...rest]))

const DATES: Array<(month: '11' | '12') => string> = [
    month => `2026-${month}-01`, month => `${month}/01/2026`, month => `${month === '12' ? 'Dec' : 'Nov'} 1, 2026`]
const AMOUNTS: Array<(value: number) => string> = [
    value => `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`,
    value => value.toFixed(2),
    value => value < 0 ? `(${Math.abs(value).toFixed(2)})` : value.toLocaleString('en-US', { minimumFractionDigits: 2 })]
const VALUES = [24, 1024.5, -3.6]
/** What brokers print beside a payment. Two items stand in two cells or on two lines. */
const EXTRAS = [
    ['Cash Dividend'], ['Balance $5230.11'], ['Balance', '5230.11'], ['5230.11'], ['Account 1234-5678'], ['Account', '12345678'], ['Cash Account'],
    ['Deposited to Account', 'Balance 5230.11'], ['Acct ...1234'], ['100 shares'], ['Shares', '100'], ['ORDINARY SHARES', '5230.11'],
    ['Amount per share', '$0.24'], ['0.24 per share'], ['at 10:30'], ['Total $46.00'], ['Ref 987654'], ['5230.11USD'], ['$0.24', 'per share'], ['$0.24', 'Amount per share'], ['$0.24', 'per share', '100 shares'], ['Amount per', 'share', '$0.24'], ['Shares: 12.25'], ['DEC 2026'], ['to account USD1024.50'], ['15%'], ['December 2026'], ['Completed']
]

function layouts() {
    const wrong: string[] = []
    let count = 0
    let right = 0
    const check = (text: string, expected: Payment[], isPlain = false) => {
        const { dividends, warnings } = parsePastedDividends(text, { today: '2026-12-22', ticker: 'XYZ' })
        const isRight = JSON.stringify(dividends.map(({ date, amount }) => [date, amount])) === JSON.stringify(expected)
        count += 1
        if (isRight) right += 1
        if (isRight ? isPlain && warnings.length : isPlain || !warnings.length) wrong.push(`${JSON.stringify(text)} gave ${JSON.stringify({ dividends, warnings })}`)
    }
    return { check, result: () => ({ count, share: right / count, wrong: wrong.slice(0, 5) }) }
}
const each = (use: (date: (month: '11' | '12') => string, amount: (value: number) => string) => void) =>
    DATES.forEach(date => AMOUNTS.forEach(amount => use(date, amount)))

describe('no layout gives a wrong result without a warning', () => {
    it('one payment', () => {
        const { check, result } = layouts()
        each((date, amount) => {
            for (const value of VALUES) for (const separator of ['\t', ' ', '\n', '\n\n']) {
                for (const parts of orders(['XYZ', date('12'), amount(value)])) check(parts.join(separator), [['2026-12-01', value]], true)
                for (const extra of EXTRAS) for (const parts of orders([['XYZ'], [date('12')], [amount(value)], extra])) {
                    check(parts.flat().join(separator), [['2026-12-01', value]])
                }
            }
        })
        expect(result()).toMatchObject({ wrong: [] })
        expect(result().share).toBeGreaterThan(0.8)
    })

    it('withheld tax without a minus', () => {
        const { check, result } = layouts()
        each((date, amount) => {
            for (const label of ['NRA Adj', 'NRA Tax', 'Foreign Tax Paid', 'Tax Withheld']) for (const separator of ['\t', ' ', '\n']) {
                for (const parts of orders(['XYZ', date('12'), amount(3.6), label])) check(parts.join(separator), [['2026-12-01', -3.6]])
            }
        })
        expect(result().wrong).toEqual([])
    })

    it('a list below a heading', () => {
        const { check, result } = layouts()
        const headings = ['', 'December 2026\n', '2 payments\n', 'Dividends\n', 'Account 1234-5678\n', 'Balance 5230.11\n', 'Total $46.00\n', 'Q4 2026\n']
        // One style of amount per style of date keeps this fast.
        DATES.forEach((date, style) => {
            const amount = [AMOUNTS[0], AMOUNTS[1], String][style]
            for (const heading of headings) for (const extra of [[], ...EXTRAS]) for (const [second, expected] of [['XYZ', 1], ['ABC', 0]] as const) {
                for (const order of orders([0, 1, 2, 3])) {
                    const block = (month: '11' | '12', name: string, value: number) =>
                        order.flatMap(part => [[name], [date(month)], [amount(value)], extra][part]).join('\n')
                    const both: Payment[] = [['2026-12-01', 24], ['2026-11-01', 22]]
                    check(`${heading}${block('12', 'XYZ', 24)}\n${block('11', second, 22)}`, both.slice(0, 1 + expected))
                }
            }
        })
        expect(result().wrong).toEqual([])
    })
})
