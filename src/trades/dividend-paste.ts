// Dividends read from text the user pasted: rows of a broker's statement or CSV file, the details
// of one payment spread over several lines, or just a date and an amount. No page, no app.

import { parseCsvRow } from '@utils/import-csv'
import type { Dividend } from '@types-gl/trade'

/** `ticker` is '' when the text names none. */
export type PastedDividend = Dividend & { ticker: string }

export interface DividendPasteResult {
    dividends: PastedDividend[]
    warnings: string[]
    /** The text names companies and no ticker, and the trade has none yet either. */
    needsTicker: boolean
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH = `(?<month>${MONTHS.join('|')})[a-z]*\\.?`
const DATE_SHAPES = [
    String.raw`\b(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?|\b)`,
    String.raw`\b(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4}|\d{2})\b`,
    String.raw`\b(?<y>20\d{2})(?<m>\d{2})(?<d>\d{2})(?:;\d{6})?\b`,
    String.raw`\b${MONTH}\s+(?<d>\d{1,2}),?\s+(?<y>\d{4})\b`,
    String.raw`(?<!\.|\$ ?)\b(?<d>\d{1,2})[ -]${MONTH}[ -](?<y>\d{4})\b`
].map(shape => new RegExp(shape, 'gi'))
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g

const CURRENCIES = 'EUR GBP JPY CAD CHF AUD NZD HKD SGD SEK NOK DKK PLN CZK HUF CNY INR KRW TWD MXN BRL ZAR ILS'.split(' ')
const CURRENCY = String.raw`(?:(?:USD|${CURRENCIES.join('|')})\s*|[$€£¥]\s*)?`
const FOREIGN_MONEY = new RegExp(String.raw`[€£¥]|\b(?:CA?|AU?|HK|NZ|S)\$|\b(?:${CURRENCIES.join('|')})\b`, 'g')

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`
/** "100 shares at 0.24", "100 x $0.24" */
const SHARES_AT_RATE = new RegExp(String.raw`${NUMBER}\s*(?:shares?|sh\.?)?\s*(?:\bat\b|@|x|×)\s*(?:\$|USD\s*)?${NUMBER}`, 'i')
/**
 * "100 shares", "Shares: 100". Never across cells or lines, where the number may be the payment, and
 * neither number of "24 shares 100", where it is not clear which one is the count.
 */
const SHARE_COUNT = new RegExp([
    String.raw`(?<![\d.]|\$ ?)${NUMBER} *shares?\b(?! *:| +\d+(?![\d.]))`,
    String.raw`(?<!per\s+)\bshares? *: *${NUMBER}(?![^\s|])`,
    String.raw`(?<!\d *|per\s+)\bshares? +(\d+)(?![^\s|]| *shares?\b)`
].join('|'), 'gi')
const MONTH_AND_YEAR = /\b(?:q[1-4]|jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)(?:uary|ruary|ch|il|ust|ember|tember|ober)?\.? +20\d{2}\b(?!\.\d)/gi
const TIME = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\b/gi
const ACCOUNT = String.raw`\b(?:account|acct)\b[ :#.]*(?:(?:no|number|ending(?: in)?)\b[ :#.]*)?`
/** Figures that are no payment. Like the share count they are looked for inside one cell. */
const OTHER_FIGURES = [
    TIME,
    MONTH_AND_YEAR,
    // "2 payments", above a list
    /\b\d+ (?:payments|dividends|transactions|items|entries|records|results)\b/gi,
    // "Balance: $5,230.11"
    new RegExp(String.raw`\bbalance\b[ :#.]*(?:as of *\|? *)?${CURRENCY}${NUMBER}`, 'gi'),
    // "Account 1234-5678", "Acct ...1234". Four digits or more, and not written like money.
    new RegExp(String.raw`${ACCOUNT}(?!-?\$|[\w*…-]*\.\d)(?=(?:[\w*…-]*?\d){4})[\w*…-]+`, 'gi'),
    /\d+(?:\.\d+)? ?%/g
]
/** "0.24 per Share", "Amount per share $0.24", also with the number in the next cell or line, or with one on each side. */
const SIGNED = String.raw`[-−(]*${CURRENCY}[-−]?\d*\.?\d+\)?(?: *(?:USD|${CURRENCIES.join('|')})\b)?`
const PER_SHARE = new RegExp(String.raw`(?:(?<![\w.])(${SIGNED})(\s*)(amount\s+)?)?(?:\bper\s+|\/ *)share\b(?:(\s*:?\s*)(${SIGNED})(?![\w%]))?`, 'gi')
/** A balance or an account number may stand in the next cell or line, and so may the payment. */
const AFTER_LABEL = new RegExp(String.raw`(?:\bbalance\b|${ACCOUNT})[\s:#.|]*[-−(]?${CURRENCY}[-−]?\d`, 'i')
/** Without cents or a dollar sign, a number this long may be a reference. */
const LONG_NUMBER = 1000
/** Stands where a figure or date was taken out, so that a dash before it is not read as the minus of the next one. */
const TAKEN_OUT = ' | '
const AMOUNT = new RegExp(String.raw`(?<![\w.:/−-])(\(?)([-−+]?)((?:\$ ?)?)([-−+]?)${NUMBER}(\)?)([-−]?)(?![\w%:/]|[.,]\d)`, 'g')

/** Words of broker texts that name no company, and so no ticker. */
const PLAIN_WORDS = new Set((`${CURRENCIES.join(' ')} USD US DIV CDIV MDIV CASH DATA TAX NRA ADR FEE QTY TOTAL PAID ON PER SHARE SHARES FROM FOR THE ` +
    'DRIP DATE SYMBOL AMOUNT CREDIT DEBIT NET GROSS BUY SELL QUAL AT AS OF ACH IRA ROTH DIVIDEND DIVIDENDS ORDINARY QUALIFIED SPECIAL PAYMENT RECEIVED ' +
    'WITHHOLDING WITHHELD FOREIGN REINVEST REINVESTED REINVESTMENT IN LIEU R/D P/D EX RECORD PAY PAYABLE ACCOUNT BALANCE JNL DEP DIVD DVD TRF').split(' '))
const COMPANY_FORMS = new Set('INC CORP COM CO ETF LTD PLC'.split(' '))
const isTicker = (text: string): boolean => /^[A-Z]{1,5}(?:[./][A-Z]{1,2})?$/.test(text) && !PLAIN_WORDS.has(text) && !COMPANY_FORMS.has(text)

function toIsoDate({ y, m, d, month }: Record<string, string>): string {
    const year = Number(y) < 100 ? 2000 + Number(y) : Number(y)
    const monthIndex = month ? MONTHS.indexOf(month.toLowerCase()) : Number(m) - 1
    const day = new Date(Date.UTC(year, monthIndex, Number(d)))
    return day.getUTCMonth() === monthIndex && day.getUTCDate() === Number(d) ? day.toISOString().slice(0, 10) : ''
}

/** Every date as YYYY-MM-DD. A date that does not exist is taken out. */
const withIsoDates = (line: string): string => DATE_SHAPES.reduce((text, shape) =>
    text.replace(shape, (...match) => toIsoDate(match.at(-1) as Record<string, string>) || ' '), line)

/** The day the money came. Of several dates without a label the latest is taken: an ex-date comes before it. */
function paymentDate(text: string): { date: string; isGuess: boolean } {
    const dates = [...text.matchAll(ISO_DATE)].map(({ 0: date, index }) => ({ date, before: text.slice(0, index) }))
    const marked = dates.find(({ before }) => /(?:P\/D|\bpa(?:id|y(?:able|ment)?)(?:\s+date|\s+on)?)\s*:?\s*$/i.test(before))
    if (marked) return { date: marked.date, isGuess: false }
    const others = dates.filter(({ before }) => !/(?:R\/D|\bas of|\bex(?:-|\s)?(?:date|dividend)?|\brecord(?:\s+date)?)\s*:?\s*$/i.test(before))
    const candidates = [...new Set((others.length ? others : dates).map(({ date }) => date))].sort()
    return { date: candidates.at(-1) ?? '', isGuess: candidates.length > 1 }
}

/** The cells of a table row one after the other, or the text itself. Commas inside numbers are gone afterwards. */
function toPlainText(line: string): string {
    // Texts from PDFs and web pages have other spaces.
    const text = withIsoDates(line.replace(/[^\S\t]/g, ' '))
    // A comma right beside a date separates two cells; one before three digits may belong to a number.
    const isCsv = /^\s*"/.test(text) || /\d{4}-\d{2}-\d{2},\S|\S,\d{4}-\d{2}-\d{2}/.test(text)
        || (text.match(/,(?!\s)(?!(?<=\d,)\d{3}(?!\d))/g) ?? []).length >= 2
    const cells = text.includes('\t') || !isCsv ? text.split('\t')
        // "$24,100" may be two cells: they stay apart, and the amount is reported as a guess.
        : parseCsvRow(text.replace(/(\$\d{1,3}),(?=\d{3}\.\d)|(?<![\d.])(\d{1,3}),(?=0\d\d(?!\d))/g, '$1$2'))
    return cells.map(cell => cell.trim()
        .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
        .replace(/(\d),(?=\d{1,2}(?!\d))/g, '$1.')).join('\t')
}

/** `isUnsure` when the text has names, and none of them is clearly a ticker. */
function findTicker(plain: string, wanted: string): { symbol: string; isUnsure: boolean } {
    const text = plain.replace(MONTH_AND_YEAR, TAKEN_OUT)
    const spellings = wanted.split(/[./ -]/).map(part => part.replace(/\W/g, '')).join('[./ -]')
    if (wanted && new RegExp(`(?<![A-Za-z0-9./])${spellings}(?![A-Za-z0-9/]|\\.\\w)`).test(text)) return { symbol: wanted, isUnsure: false }
    const names = text.split(/[^A-Za-z0-9./]+/).filter(word => /[A-Za-z]/.test(word) && !PLAIN_WORDS.has(word.toUpperCase()))
    const cells = text.split(/[\t\n]/).map(cell => cell.trim())
    const besideDate = cells.filter(cell => cell.includes('|')).map(cell => cell.replaceAll('|', ' ').trim())
    const symbol = [
        text.match(/\b([A-Z./]{1,8})\s?\([A-Z]{2}[A-Z0-9]{9}\d\)/)?.[1],
        text.match(/\(([A-Z./]{1,8})\)/)?.[1],
        ...cells,
        ...besideDate,
        text.match(/\b(?:from|for)\s+([A-Z./]{1,8})(?![\w./])/)?.[1],
        // One word alone is a ticker, several are the name of a company.
        names.length === 1 ? names[0] : ''
    ].find((candidate): candidate is string => Boolean(candidate) && isTicker(candidate!)) ?? ''
    // A word beside the date may also be a code of the broker.
    const isCode = besideDate.includes(symbol) && !cells.includes(symbol) && names.length > 1
    return { symbol, isUnsure: isCode || !symbol && names.length > 0 }
}

interface FoundAmount { amount: number; isMoney: boolean; isGuess: boolean; isSignUnclear: boolean }

const isTax = (text: string): boolean => /\btax\b(?![- ]*(?:exempt|free|managed|advantaged))|withh|(?<!non[- ]?)\bNRA\b(?![- ]*(?:tax[- ]*)?exempt)/i.test(text)
const isTaxDue = (text: string): boolean => isTax(text) && !/\brefund|\brevers/i.test(text)

interface Remains { rest: string; shareCounts: number[]; rate: number; isUnclear: boolean }

/** Takes out the figures that are no payment. `isUnclear` when one of them could be the payment after all. */
function setAside(text: string): Remains {
    const shareCounts: number[] = []
    let rate = 0
    let isUnclear = false
    const valueOf = (figure: string) => Number(/\d*\.?\d+/.exec(figure)![0])
    const rest = OTHER_FIGURES.reduce((left, figure) => left.replace(figure, TAKEN_OUT), text)
        .replace(SHARE_COUNT, (_count, ...numbers: Array<string | undefined>) => {
            shareCounts.push(Number(numbers.slice(0, 3).find(Boolean)))
            return TAKEN_OUT
        })
        .replace(PER_SHARE, (_label, before?: string, gap = '', amountWord?: string, gapAfter = '', after?: string) => {
            const isOneCell = !/[\t\n]/.test(gap)
            const cell = (kept: string) => `\t${kept}\t`
            if (before && isOneCell && !amountWord) {
                // "0.24 per share", then perhaps the payment
                rate = Math.max(rate, valueOf(before))
                return after ? cell(after) : TAKEN_OUT
            }
            if (before && after) {
                const isRateAfter = valueOf(after) < valueOf(before)
                rate = Math.max(rate, Math.min(valueOf(before), valueOf(after)))
                isUnclear ||= !isRateAfter || !amountWord && /[\t\n]/.test(gapAfter)
                return cell(isRateAfter ? before : after)
            }
            if (after) rate = Math.max(rate, valueOf(after))
            if (!before) return TAKEN_OUT
            isUnclear = true
            if (amountWord) return cell(before)
            rate = Math.max(rate, valueOf(before))
            return TAKEN_OUT
        })
    return { rest, shareCounts, rate, isUnclear }
}

/**
 * `plain` has no dates any more. The amount is a guess unless every number in the text is explained:
 * what is set aside or not understood could have been the payment.
 */
function findAmount(plain: string): FoundAmount | null {
    const text = plain.replace(TIME, TAKEN_OUT)
    const atRate = SHARES_AT_RATE.exec(text)
    const product = atRate ? Math.round(Number(atRate[1]) * Number(atRate[2]) * 100) / 100 : 0
    const { rest, shareCounts, rate, isUnclear } = setAside(atRate ? text.replace(atRate[0], TAKEN_OUT) : text)
    const isUnexplained = isUnclear || AFTER_LABEL.test(rest) || /(?<![A-Za-z\d])\d/.test(rest.replace(AMOUNT, TAKEN_OUT))

    const found = [...rest.matchAll(AMOUNT)].map(({ 0: whole, 1: open, 2: before, 3: dollar, 4: after, 5: digits, 6: close, 7: behind, index }) => {
        // "- 24.00" and "24.00-" are negative when nothing else is in the cell; else it may be a dash.
        const left = rest.slice(0, index)
        const endsCell = /^ *(?:$|[\t\n])/.test(rest.slice(index + whole.length))
        const hasDash = /[-−] {1,3}$/.test(left) || Boolean(behind)
        const isDashMinus = endsCell && (Boolean(behind) || /(?:^|[\t\n]) *[-−] {1,3}$/.test(left))
        const isMinus = /[-−]/.test(before + after) || Boolean(open && close) || isDashMinus || hasDash && isTaxDue(text)
        const isMoney = Boolean(dollar) || /\.\d\d$/.test(digits)
        const isAccount = !isMoney && Number(digits) >= LONG_NUMBER && /\b(?:account|acct)\b[\s:#.|]*$/i.test(left)
        return {
            value: Number(digits) * (isMinus ? -1 : 1), isMoney, isSignUnclear: hasDash && !isDashMinus,
            // Taken only when there is nothing else.
            isOther: isAccount || /\bbalance\b[\s:#.|]*$|\bshares? +$/i.test(left)
        }
    }).filter(({ value }) => value !== 0)
    if (!found.length) return product ? { amount: product, isMoney: true, isGuess: isUnexplained, isSignUnclear: false } : null
    if (found.length === 1) {
        const [{ value, isMoney, isSignUnclear }] = found
        // Less than a cent per share is the rate, not the payment.
        const isDoubtful = Math.abs(value) < rate || shareCounts.some(count => Math.abs(value) < count * 0.01) || !isMoney && Number.isInteger(value) && Math.abs(value) >= LONG_NUMBER
        return { amount: value, isMoney, isGuess: isUnexplained || isDoubtful, isSignUnclear }
    }
    // Shares, rate and total; else the first that is written like money: a balance comes later.
    const total = found.find(({ value }, index) => index >= 1 && [...shareCounts, found[index - 2]?.value ?? 0]
        .some(count => Math.abs(count * found[index - 1].value - Math.abs(value)) < 0.01))
    if (total) return { amount: total.value, isMoney: true, isGuess: isUnexplained, isSignUnclear: total.isSignUnclear }
    const others = found.filter(({ isOther }) => !isOther)
    const first = others.find(({ isMoney }) => isMoney) ?? others.at(-1) ?? found[0]
    return { amount: first.value, isMoney: first.isMoney, isGuess: true, isSignUnclear: first.isSignUnclear }
}

const withoutDates = (text: string): string => text.replace(ISO_DATE, TAKEN_OUT)
const hasDate = (text: string): boolean => text.search(ISO_DATE) >= 0
const hasAmount = (text: string): boolean => findAmount(withoutDates(text)) !== null

/** The first currency other than the dollar, not counting a rate per share. */
function foreignCurrency(text: string, ticker: string): string {
    const { rest } = setAside(text)
    return [...rest.matchAll(FOREIGN_MONEY)].map(([currency]) => currency).find(currency => currency !== ticker) ?? ''
}

const noteOf = (text: string): string =>
    isTax(text) ? 'Withholding tax' : /in lieu/i.test(text) ? 'Payment in lieu' : /\bspecial\b/i.test(text) ? 'Special dividend' : ''

/** Shares bought with the dividend, accruals, orders and interest. */
function isOtherActivity(text: string, amount: number): boolean {
    if (/\baccrual/i.test(text)) return true
    const isDividend = /\bdiv/i.test(text)
    if (/\breinvest/i.test(text)) return !isDividend || amount < 0
    return !isDividend && /\b(?:buy|sell|bought|sold|bto|sto|btc|stc|put|call|interest)\b/i.test(text)
}

/** One payment. `body` starts at its date. */
interface Block { text: string; body: string }

/** The amount below the date, unless only the one above it is written like money. Two amounts make it a guess. */
function amountOf({ text, body }: Block): FoundAmount {
    const all = findAmount(withoutDates(text))!
    const below = findAmount(withoutDates(body))
    if (!below || below.amount === all.amount && !all.isGuess) return all
    const above = findAmount(withoutDates(text.slice(0, text.length - body.length)))
    if (!above) return { ...below, isGuess: below.isGuess || all.isGuess }
    return { ...(above.isMoney && !below.isMoney ? above : below), isGuess: true }
}

/**
 * Splits lines that are complete only together into payments. All have their amount above the date,
 * or all below it. Null when that is not clear, or when a name could belong to the payment before or
 * after it.
 */
function splitPayments(lines: string[]): Block[] | null {
    // Dates without an amount between them belong to one payment.
    const groups: { first: number; last: number }[] = []
    let hasAmountSince = true
    lines.forEach((line, index) => {
        if (hasDate(line)) {
            if (hasAmountSince) groups.push({ first: index, last: index })
            else groups.at(-1)!.last = index
            hasAmountSince = false
        } else if (hasAmount(line)) hasAmountSince = true
    })
    if (!groups.length) return []

    const isDateFirst = groups[0].first === 0
    const isAmountAbove = lines.slice(0, groups[0].first).some(hasAmount)
    const isAmountBelow = lines.slice(groups.at(-1)!.last + 1).some(hasAmount)
    const symbols = new Set(lines.map(line => findTicker(withoutDates(line), '').symbol).filter(Boolean))
    const endsWithOther = !hasDate(lines.at(-1)!) && !hasAmount(lines.at(-1)!)
    if (groups.length > 1 && !isDateFirst && (isAmountAbove === isAmountBelow || symbols.size > 1 && endsWithOther)) return null

    const startOf = (index: number): number => {
        if (index === 0) return 0
        if (isDateFirst) return groups[index].first
        const previous = groups[index - 1].last
        if (isAmountAbove) return previous + 1
        return previous + 1 + lines.slice(previous + 1, groups[index].first).findLastIndex(hasAmount) + 1
    }
    return groups.map(({ first }, index) => {
        const end = index + 1 < groups.length ? startOf(index + 1) : lines.length
        return { text: lines.slice(startOf(index), end).join('\n'), body: lines.slice(first, end).join('\n') }
    })
}

/** The payments of the text: complete lines, and the lines between them put together. */
function findBlocks(input: string): { blocks: Block[]; incomplete: number; unclear: number } {
    const blocks: Block[] = []
    let incomplete = 0
    let unclear = 0
    let pending: string[] = []
    const flush = () => {
        // Empty lines separate payments only when each part is a whole payment.
        const parts = pending.join('\n').split(/\n{2,}/).map(part => part.split('\n').filter(Boolean)).filter(part => part.length)
        const isSeparated = parts.every(part => part.some(hasDate) && part.some(hasAmount))
        for (const part of isSeparated ? parts : [parts.flat()]) addPayments(part)
        pending = []
    }
    const addPayments = (lines: string[]) => {
        const payments = splitPayments(lines)
        if (!payments) unclear += lines.length
        else if (!payments.length) incomplete += lines.length
        else for (const payment of payments) {
            if (hasAmount(payment.text)) blocks.push(payment)
            else incomplete += payment.text.split('\n').length
        }
    }
    for (const line of input.split(/\r?\n/).map(toPlainText)) {
        if (hasDate(line) && hasAmount(line)) {
            flush()
            blocks.push({ text: line, body: line })
        } else pending.push(line.trim() ? line : '')
    }
    flush()
    return { blocks, incomplete, unclear }
}

const countLines = (count: number): string => `${count} line${count === 1 ? '' : 's'}`
const countPayments = (count: number): string => `${count} payment${count === 1 ? '' : 's'}`

/**
 * `ticker` is the one of the trade: payments of other tickers are left out. Everything left out or
 * guessed is named in the warnings. Dates after `today` are refused, as that money has not been received.
 */
export function parsePastedDividends(input: string, { today, ticker = '' }: { today: string; ticker?: string }): DividendPasteResult {
    const dividends: PastedDividend[] = []
    const otherTickers = new Set<string>()
    const currencies = new Set<string>()
    let needsTicker = false
    const count = { other: 0, foreign: 0, future: 0, amounts: 0, dates: 0, signs: 0, taxes: 0, names: 0 }
    const { blocks, incomplete, unclear } = findBlocks(input)

    for (const block of blocks) {
        const { text } = block
        const { date, isGuess: isDateGuess } = paymentDate(text)
        const plain = withoutDates(text)
        const found = amountOf(block)
        const { symbol, isUnsure } = findTicker(plain, ticker)
        const currency = foreignCurrency(plain, symbol)
        if (isOtherActivity(text, found.amount)) count.other += 1
        else if (ticker && symbol && symbol !== ticker) otherTickers.add(symbol)
        else if (currency) {
            count.foreign += 1
            currencies.add(currency)
        } else if (date > today) count.future += 1
        else {
            if (found.isGuess) count.amounts += 1
            if (found.isSignUnclear) count.signs += 1
            if (isDateGuess) count.dates += 1
            if (isUnsure) {
                if (ticker) count.names += 1
                else needsTicker = true
            }
            const note = noteOf(text)
            if (isTaxDue(text) && found.amount > 0) count.taxes += 1
            dividends.push({ ticker: symbol, date, amount: found.amount, ...(note ? { note } : {}) })
        }
    }

    const warnings = [
        otherTickers.size && `Skipped dividends of ${[...otherTickers].join(', ')}: this trade is for ${ticker}.`,
        count.other && `Skipped ${countLines(count.other)} that are no dividend. Shares bought with a dividend belong in the legs.`,
        count.foreign && `Skipped ${countPayments(count.foreign)} in another currency (${[...currencies].join(', ')}). Enter the amount in dollars.`,
        count.future && `Skipped ${countLines(count.future)} with a date in the future.`,
        count.amounts && `${countPayments(count.amounts)} had several amounts or an unclear number. Check the one that was taken.`,
        count.dates && `${countPayments(count.dates)} had several dates. The latest was taken; check it.`,
        count.signs && `${countPayments(count.signs)} had a dash next to the amount. Check whether it is negative.`,
        count.taxes && `${countPayments(count.taxes)} of tax had no minus. Enter one unless it is a refund.`,
        count.names && `${countPayments(count.names)} named no ticker. Check that they belong to ${ticker}.`,
        unclear && `Skipped ${countLines(unclear)}: it is not clear which payment they belong to. Put an empty line between the payments.`,
        incomplete && `Skipped ${countLines(incomplete)} without a date and an amount.`
    ].filter((warning): warning is string => Boolean(warning))
    if (!dividends.length && !warnings.length) warnings.push('Paste at least one line with a date and an amount.')
    return { dividends, warnings, needsTicker }
}
