// The words for an item, the same in a message and in an image. Knows nothing about either.

import { formatCurrency } from '@utils/formatting'
import { parseCalendarDate } from '@utils/dates'
import type { IdeaView, SharedIdea, SharedItem, SharedLeg, SharedStep } from './shared-item'

export const NOTICE = 'Shared via GammaLedger.com. Self-reported, not advice.'
export const VIEW_NAMES: Record<IdeaView, string> = { bullish: 'Bullish', neutral: 'Neutral', bearish: 'Bearish' }

export interface WordedFact { label: string; value: string; tone?: 'gain' | 'loss' }
export interface WordedStep { heading: string; lines: string[] }
export interface Wording {
    title: string
    subtitle: string
    steps: WordedStep[]
    facts: WordedFact[]
    /** The user's own words. */
    said?: { label: string; text: string }
}

/** More lines than this in one step would push everything else out of a message. */
const MAX_LINES = 8

export function dayText(date: string): string {
    const day = parseCalendarDate(date)
    // British English shortens every month to three letters but September.
    return day ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(day).replace('Sept', 'Sep') : ''
}

const numberText = (value: number, least: number, most: number): string =>
    new Intl.NumberFormat('en-US', { minimumFractionDigits: least, maximumFractionDigits: most }).format(value)
const daysText = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`
const toneOf = (value: number): Pick<WordedFact, 'tone'> => value > 0 ? { tone: 'gain' } : value < 0 ? { tone: 'loss' } : {}
/** A gain or loss carries a sign, so that it never depends on the color. */
const signed = (value: number, text: string): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${text}`

function legText({ action, type, strike, expiration, price, quantity }: SharedLeg): string {
    const isOption = type === 'put' || type === 'call'
    return [
        action,
        quantity === undefined ? '' : isOption ? `${numberText(quantity, 0, 6)} ×` : numberText(quantity, 0, 6),
        strike === undefined ? type : `${numberText(strike, 0, 4)}${type === 'put' ? 'P' : 'C'}`,
        expiration ? dayText(expiration) : '',
        price === undefined ? '' : `at ${numberText(price, 2, 4)}`
    ].filter(Boolean).join(' ')
}

function stepText({ what, date, legs }: SharedStep): WordedStep {
    const lines = legs.map(legText), left = lines.length - MAX_LINES
    return {
        heading: date ? `${what}, ${dayText(date)}` : what,
        lines: left > 0 ? [...lines.slice(0, MAX_LINES), `… and ${left} more`] : lines
    }
}

/** Keeps how a trade began and how it went on last, `count` steps in all, and says what is missing. */
export function shortenSteps(steps: WordedStep[], count: number): WordedStep[] {
    const left = steps.length - count
    if (left <= 0) return steps
    const last = count > 1 ? steps.slice(1 - count) : []
    return [steps[0], { heading: `… ${left} ${left === 1 ? 'step' : 'steps'} left out`, lines: [] }, ...last]
}

function ideaWording({ ticker, view, setup, target, thesis }: SharedIdea): Wording {
    const facts: WordedFact[] = []
    if (setup) facts.push({ label: 'Setup', value: setup })
    if (target) facts.push({ label: 'Target price', value: `${target.direction === 'up' ? 'rises to' : 'drops to'} ${formatCurrency(target.price)}` })
    return { title: `${ticker} · ${VIEW_NAMES[view]}`, subtitle: 'Idea', steps: [], facts, ...(thesis ? { said: { label: 'Thesis', text: thesis } } : {}) }
}

function resultFacts(item: Exclude<SharedItem, SharedIdea>): WordedFact[] {
    const { returnPct, unlimitedRisk, profit, withDividends, fees } = item
    const facts: WordedFact[] = []
    if (returnPct !== undefined) {
        facts.push({ label: 'Return on the most capital at risk', value: signed(returnPct, `${numberText(Math.abs(returnPct), 0, 2)}%`), ...toneOf(returnPct) })
    }
    if (unlimitedRisk) facts.push({ label: 'Maximum risk', value: 'Unlimited' })
    if (profit) {
        facts.push({ label: profit.soFar ? 'Realized so far' : 'Profit or loss', value: signed(profit.amount, formatCurrency(Math.abs(profit.amount))), ...toneOf(profit.amount) })
    }
    if (withDividends) facts.push({ label: 'Dividends', value: profit?.dividends ? `${formatCurrency(profit.dividends, { signed: true })}, included` : 'included' })
    if (fees !== undefined) facts.push({ label: 'Fees', value: formatCurrency(fees) })
    return facts
}

export function wordingOf(item: SharedItem): Wording {
    if (item.kind === 'idea') return ideaWording(item)
    const isRunning = item.state === 'Open' || item.state === 'Partly closed' || item.state === 'Assigned'
    const held = item.daysHeld === undefined ? '' : isRunning ? `day ${item.daysHeld}` : `held ${daysText(item.daysHeld)}`
    const said = item.kind === 'question' ? { label: 'Question', text: item.question }
        : item.comment ? { label: 'Comment', text: item.comment } : undefined
    return {
        title: [item.ticker, item.strategy].filter(Boolean).join(' · ') || 'Options trade',
        subtitle: [item.state, held].filter(Boolean).join(' · '),
        steps: item.steps.map(stepText),
        facts: resultFacts(item),
        ...(said ? { said } : {})
    }
}
