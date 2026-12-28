// Dividends read from text the user pasted: rows of a broker's statement or CSV file, the details
// of one payment spread over several lines, or just a date and an amount. No page, no app.

import { parseCsvRow } from '@utils/import-csv'
import type { Dividend } from '@types-gl/trade'

/** `ticker` is '' when the text names none. */
export type PastedDividend = Dividend & { ticker: string }

export interface DividendPasteResult {
    dividends: PastedDividend[]
    warnings: string[]
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH = `(?<month>${MONTHS.join('|')})[a-z]*\\.?`
const DATE_SHAPES = [
    String.raw`\b(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})\b`,
    String.raw`\b(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4}|\d{2})\b`,
    String.raw`\b(?<y>20\d{2})(?<m>\d{2})(?<d>\d{2})\b`,
    String.raw`\b${MONTH}\s+(?<d>\d{1,2}),?\s+(?<y>\d{4})\b`,
    String.raw`\b(?<d>\d{1,2})[\s-]${MONTH}[\s-](?<y>\d{4})\b`
].map(shape => new RegExp(shape, 'gi'))

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`
/** "100 shares at 0.24", "100 x $0.24" */
const SHARES_AT_RATE = new RegExp(String.raw`${NUMBER}\s*(?:shares?|sh\.?)?\s*(?:\bat\b|@|x|×)\s*(?:\$|USD\s*)?${NUMBER}`, 'i')
/** Figures that are no payment: "0.24 per Share", "Amount per share $0.24", "100 shares", a time of day. */
const OTHER_FIGURES = [
    new RegExp(String.raw`(?:\$|USD\s*)?${NUMBER}\s*(?:USD\s*)?(?:\bper\b|\/)\s*share`, 'gi'),
    new RegExp(String.raw`per\s+share\s*:?\s*\$?${NUMBER}`, 'gi'),
    new RegExp(String.raw`${NUMBER}\s*shares?\b`, 'gi'),
    new RegExp(String.raw`\bshares?\s*:?\s+${NUMBER}(?!\S)`, 'gi'),
    /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\b/gi
]
const AMOUNT = new RegExp(String.raw`(?<![\w.:/-])(\(?)([-−+]?)(\$?)([-−+]?)${NUMBER}(\)?)(?![\w%:/]|[.,]\d)`, 'g')

/** Capital letters in broker texts that are no ticker. */
const NOT_A_TICKER = new Set(('USD EUR GBP CAD CHF US DIV CDIV MDIV CASH DATA TAX NRA ADR FEE QTY TOTAL PAID ON PER SHARE SHARES FROM FOR THE ' +
    'DRIP INC CORP COM CO ETF LTD PLC DATE SYMBOL AMOUNT CREDIT NET GROSS BUY SELL QUAL AT AS OF').split(' '))
const isTicker = (text: string): boolean => /^[A-Z]{1,5}(?:[./][A-Z]{1,2})?$/.test(text) && !NOT_A_TICKER.has(text)

interface FoundDate { index: number; end: number; iso: string }

function findDates(text: string): FoundDate[] {
    return DATE_SHAPES.flatMap(shape => [...text.matchAll(shape)].map(match => {
        const { y, m, d, month } = match.groups!
        const year = Number(y) < 100 ? 2000 + Number(y) : Number(y)
        const monthIndex = month ? MONTHS.indexOf(month.toLowerCase()) : Number(m) - 1
        const day = new Date(Date.UTC(year, monthIndex, Number(d)))
        const exists = day.getUTCMonth() === monthIndex && day.getUTCDate() === Number(d)
        return { index: match.index, end: match.index + match[0].length, iso: exists ? day.toISOString().slice(0, 10) : '' }
    })).sort((a, b) => a.index - b.index)
}

/** The day the money came: the one marked as payment date, else the first one. */
function paymentDate(text: string, dates: FoundDate[]): string {
    const marked = dates.find(({ index }) => /(?:P\/D|\bpa(?:id|y(?:able|ment)?)(?:\s+date|\s+on)?)\s*:?\s*$/i.test(text.slice(0, index)))
    return (marked ?? dates.find(({ iso }) => iso))?.iso ?? ''
}

/** The cells of a table row one after the other, or the text itself. Commas inside numbers are gone afterwards. */
function toPlainText(line: string): string {
    const isCsv = /^\s*"/.test(line) || (line.match(/,(?!\s)/g) ?? []).length >= 2
    const cells = line.includes('\t') || !isCsv ? line.split('\t') : parseCsvRow(line)
    return cells.map(cell => cell.trim()
        .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
        .replace(/(\d),(?=\d{1,2}(?!\d))/g, '$1.')).join('\t')
}

function findTicker(text: string, wanted: string): string {
    const words = text.split(/[^A-Za-z0-9./]+/)
    if (wanted && words.includes(wanted)) return wanted
    const candidates = [
        text.match(/\b([A-Z.]{1,7})\s?\([A-Z]{2}[A-Z0-9]{9}\d\)/)?.[1],
        text.match(/\(([A-Z.]{1,7})\)/)?.[1],
        ...text.split('\t').map(cell => cell.trim()),
        text.match(/\b(?:from|for)\s+([A-Z.]{1,7})\b/)?.[1],
        ...words
    ]
    return candidates.find((candidate): candidate is string => Boolean(candidate) && isTicker(candidate!)) ?? ''
}

interface FoundAmount { amount: number; isGuess: boolean }

function findAmount(text: string): FoundAmount | null {
    const atRate = SHARES_AT_RATE.exec(text)
    const product = atRate ? Math.round(Number(atRate[1]) * Number(atRate[2]) * 100) / 100 : 0
    let rest = atRate ? text.replace(atRate[0], ' ') : text
    for (const figure of OTHER_FIGURES) rest = rest.replace(figure, ' ')
    const found = [...rest.matchAll(AMOUNT)].map(([, open, before, dollar, after, digits, close]) => ({
        value: Number(digits) * (/[-−]/.test(before + after) || (open && close) ? -1 : 1),
        isMoney: Boolean(dollar) || /\.\d\d$/.test(digits)
    })).filter(({ value }) => value !== 0)
    if (!found.length) return product ? { amount: product, isGuess: false } : null
    if (found.length === 1) return { amount: found[0].value, isGuess: false }
    // Shares, rate and total in three columns; else the first that is written like money: a balance comes later.
    const total = found.find(({ value }, index) => index >= 2 && Math.abs(found[index - 2].value * found[index - 1].value - Math.abs(value)) < 0.01)
    if (total) return { amount: total.value, isGuess: false }
    return { amount: (found.find(({ isMoney }) => isMoney) ?? found.at(-1)!).value, isGuess: true }
}

const noteOf = (text: string): string =>
    /\btax\b|withh|\bNRA\b/i.test(text) ? 'Withholding tax' : /in lieu/i.test(text) ? 'Payment in lieu' : /\bspecial\b/i.test(text) ? 'Special dividend' : ''

/** Shares bought with the dividend, orders and interest. */
function isOtherActivity(text: string, amount: number): boolean {
    const isDividend = /\bdiv/i.test(text)
    if (/\breinvest/i.test(text)) return !isDividend || amount < 0
    return !isDividend && /\b(?:buy|sell|bought|sold|bto|sto|btc|stc|put|call|interest)\b/i.test(text)
}

const countLines = (count: number): string => `${count} line${count === 1 ? '' : 's'}`

/**
 * `ticker` is the one of the trade: payments of other tickers are left out. Everything left out is
 * named in the warnings. Dates after `today` are refused, as that money has not been received.
 */
export function parsePastedDividends(input: string, { today, ticker = '' }: { today: string; ticker?: string }): DividendPasteResult {
    const dividends: PastedDividend[] = []
    const otherTickers = new Set<string>()
    const skipped = { incomplete: 0, other: 0, future: 0, guessed: 0 }

    /** False while the text has no date or no amount yet. */
    const read = (text: string): boolean => {
        const dates = findDates(text)
        const date = paymentDate(text, dates)
        const withoutDates = dates.reduceRight((rest, { index, end }) => `${rest.slice(0, index)} ${rest.slice(end)}`, text)
        const found = findAmount(withoutDates)
        if (!date || !found) return false
        const symbol = findTicker(withoutDates, ticker)
        if (isOtherActivity(text, found.amount)) skipped.other += 1
        else if (ticker && symbol && symbol !== ticker) otherTickers.add(symbol)
        else if (date > today) skipped.future += 1
        else {
            if (found.isGuess) skipped.guessed += 1
            const note = noteOf(text)
            dividends.push({ ticker: symbol, date, amount: found.amount, ...(note ? { note } : {}) })
        }
        return true
    }

    let pending: string[] = []
    for (const line of input.split(/\r?\n/).filter(text => text.trim()).map(toPlainText)) {
        if (read(line)) {
            skipped.incomplete += pending.length
            pending = []
            continue
        }
        pending.push(line)
        if (pending.length > 1 && read(pending.join('\n'))) pending = []
    }
    skipped.incomplete += pending.length

    const warnings: string[] = []
    if (otherTickers.size) warnings.push(`Skipped dividends of ${[...otherTickers].join(', ')}: this trade is for ${ticker}.`)
    if (skipped.other) warnings.push(`Skipped ${countLines(skipped.other)} that are no dividend. Shares bought with a dividend belong in the legs.`)
    if (skipped.future) warnings.push(`Skipped ${countLines(skipped.future)} with a date in the future.`)
    if (skipped.guessed) warnings.push(`${countLines(skipped.guessed)} had several amounts. Check the one that was taken.`)
    if (skipped.incomplete) warnings.push(`Skipped ${countLines(skipped.incomplete)} without a date and an amount.`)
    if (!dividends.length && !warnings.length) warnings.push('Paste at least one line with a date and an amount.')
    return { dividends, warnings }
}
