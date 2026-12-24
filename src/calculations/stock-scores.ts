// src/calculations/stock-scores.ts — the four position-detail score grades (Risk, Own?, Balance
// Sheet, Cheap?). Pure functions of StockMetrics; shared by the panel and the AI fact builders.
// All limits are rules of thumb, not tested predictions.

import type { StockMetrics } from '../types/integrations.js'

/** 'none' = not rated: the data is missing or the rule does not fit the company. */
export type RiskTrafficLight = 'green' | 'yellow' | 'red' | 'none'
export type ConvictionGrade = 'safe' | 'caution' | 'avoid' | 'none'
export type HealthGrade = 'healthy' | 'ok' | 'weak' | 'none'
export type ValuationGrade = 'cheap' | 'fair' | 'expensive' | 'none'

export interface ScoreFact { label: string; value: string }

export interface Score<Grade extends string> {
  grade: Grade
  /** The figures in one line. */
  detail: string
  /** What decided the grade, in one sentence. */
  reason: string
  /** The figures as rows for the tooltip. */
  facts: ScoreFact[]
}

/** What a score needs beyond the metrics. */
export interface ScoreContext {
  industry?: string | null
  /** Date of an earnings report that falls before the open position expires. */
  earningsBeforeExpiration?: string | null
}

const number = (v: number, digits = 1) => v.toLocaleString('en-US', { maximumFractionDigits: digits })
const percent = (v: number) => `${v > 0 ? '+' : ''}${number(v)}%`
const times = (v: number) => `${number(v, v < 10 ? 1 : 0)}×`
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const joinKnown = (parts: Array<string | null>) => parts.filter(Boolean).join(' · ') || '—'

/** From the earnings per share: Finnhub's margins are sometimes negative for companies with a profit. */
const hasLoss = (m: StockMetrics) => m.epsTTM !== null && m.epsTTM < 0

/** Banks and insurers live on borrowed money: debt and liquidity ratios say nothing about them. */
const isFinancial = (industry: string | null | undefined) => /bank|insurance|financial/i.test(industry ?? '')

/** Net profit far above operating profit: sold stakes, revalued investments or tax effects, which make the P/E look low. */
export function hasOutsideGains(m: StockMetrics, industry?: string | null): boolean {
  const { netMarginTTM: net, operatingMarginTTM: operating } = m
  return !isFinancial(industry) && net !== null && operating !== null && operating > 0 && net > 1.2 * operating
}

/** The last `count` years, oldest first. */
export function lastYears(series: StockMetrics['peAnnualSeries'], count: number): number[] {
  return [...series].sort((a, b) => a.period.localeCompare(b.period)).slice(-count).map(year => year.v)
}

/** Pre-trade Risk Score: market sensitivity, volatility, recent moves and earnings into 🔴/🟡/🟢. */
export function computePreTradeRiskScore(m: StockMetrics, context: ScoreContext = {}): Score<RiskTrafficLight> {
  const { beta, vol3MonthStd: hv, return5Day: r5d, return13Week: r13w, return52Week: r52w } = m
  const over = (value: number | null, limit: number) => value !== null && value > limit
  const fell = (value: number | null, limit: number) => value !== null && value < -limit

  const red: string[] = []
  if (over(beta, 1.5)) red.push(`beta ${number(beta!, 2)} (limit 1.5)`)
  if (over(hv, 50)) red.push(`volatility ${number(hv!, 0)}% (limit 50%)`)
  if (fell(r5d, 5) && fell(r52w, 15)) red.push(`down ${number(-r5d!)}% in 5 days and ${number(-r52w!)}% in 52 weeks`)
  if (fell(r13w, 30)) red.push(`down ${number(-r13w!)}% in 13 weeks (limit 30%)`)

  const yellow: string[] = []
  if (over(beta, 1.2)) yellow.push(`beta ${number(beta!, 2)} (limit 1.2)`)
  if (over(hv, 30)) yellow.push(`volatility ${number(hv!, 0)}% (limit 30%)`)
  if (fell(r5d, 3)) yellow.push(`down ${number(-r5d!)}% in 5 days (limit 3%)`)
  if (over(r5d, 8)) yellow.push(`up ${number(r5d!)}% in 5 days (limit 8%)`)
  if (fell(r13w, 15)) yellow.push(`down ${number(-r13w!)}% in 13 weeks (limit 15%)`)

  const earnings = context.earningsBeforeExpiration
    ? [`earnings on ${context.earningsBeforeExpiration}, before this position expires`] : []
  const why = [...(red.length ? red : yellow), ...earnings]
  const grade = red.length ? 'red' : why.length ? 'yellow' : beta === null && hv === null ? 'none' : 'green'
  const known: Array<[string, string, string | null]> = [
    ['Beta', 'β', beta === null ? null : beta.toFixed(1)],
    ['Volatility (3 months, annualized)', 'HV', hv === null ? null : `${hv.toFixed(0)}%`],
    ['5-day return', '5D ', r5d === null ? null : percent(r5d)],
    ['13-week return', '13W ', r13w === null ? null : percent(r13w)],
    ['52-week return', '52W ', r52w === null ? null : percent(r52w)]
  ]
  return {
    grade,
    detail: joinKnown(known.slice(0, 4).map(([, short, value]) => value === null ? null : short + value)),
    reason: grade === 'none' ? 'No beta or volatility from Finnhub'
      : grade === 'green' ? 'Everything known is within the limits' : capitalize(why.join('; ')),
    facts: known.flatMap(([label, , value]) => value === null ? [] : [{ label, value }])
  }
}

/** Can the company pay its bills? Weak ratios are forgiven when its profit easily pays the interest. */
export function computeBalanceSheetScore(m: StockMetrics, context: ScoreContext = {}): Score<HealthGrade> {
  const { currentRatio: cr, debtToEquity: de } = m
  // Finnhub's coverage is negative for some companies with a solid profit: then it says nothing.
  const coverage = m.interestCoverage !== null && m.interestCoverage >= 0 ? m.interestCoverage : null
  const detail = joinKnown([
    cr !== null ? `CR ${cr.toFixed(1)}` : null, de !== null ? `D/E ${de.toFixed(1)}` : null, coverage !== null ? `IC ${times(coverage)}` : null
  ])
  const facts: ScoreFact[] = [
    { label: 'Current ratio', value: cr === null ? '—' : cr.toFixed(2) },
    { label: 'Debt / equity', value: de === null ? '—' : de.toFixed(2) },
    { label: 'Interest coverage', value: coverage === null ? '—' : times(coverage) }
  ]
  const result = (grade: HealthGrade, reason: string) => ({ grade, detail, reason, facts })
  if (isFinancial(context.industry)) return result('none', 'These ratios do not fit banks, insurers and other financial companies')
  if (cr === null) return result('none', 'No current ratio from Finnhub')

  const ratios: string[] = []
  if (cr < 1) ratios.push(`current ratio ${cr.toFixed(2)} is below 1`)
  if (de !== null && de > 2) ratios.push(`debt is ${times(de)} equity (limit 2)`)
  if (de !== null && de < 0) ratios.push('debts are larger than assets')
  const barelyCovered = coverage !== null && coverage < 1.5 && (de === null || de > 0.5 || de < 0)
  const wellCovered = coverage !== null && coverage > 5 && !hasLoss(m)

  if (barelyCovered) return result('weak', capitalize([...ratios, `profit covers the interest only ${times(coverage)}`].join('; ')))
  if (ratios.length) {
    return wellCovered
      ? result('ok', capitalize(`${ratios.join('; ')}, but profit covers the interest ${times(coverage)}`))
      : result('weak', capitalize(ratios.join('; ')))
  }
  if (hasLoss(m)) return result('ok', 'The ratios are fine, but the company makes a loss')
  const littleDebt = de === null || de < 0.5
  if (cr >= 1.5 && littleDebt && (coverage === null || wellCovered)) return result('healthy', 'Enough liquid assets and little debt')
  return result('ok', 'Nothing critical, but not every figure is strong')
}

/** P/E against the company's own last 5 fiscal years, or forward P/E when that history is too short. */
export function computeValuationScore(m: StockMetrics, context: ScoreContext = {}): Score<ValuationGrade> {
  const { peTTM: pe, forwardPE } = m
  const facts: ScoreFact[] = [
    { label: 'P/E, last 12 months', value: pe === null ? '—' : times(pe) },
    { label: 'Forward P/E', value: forwardPE === null ? '—' : times(forwardPE) }
  ]
  if (hasLoss(m)) {
    return { grade: 'none', detail: `EPS ${m.epsTTM!.toFixed(2)}`, reason: 'A loss over the last 12 months, so there is no P/E to judge', facts }
  }
  const outsideGains = hasOutsideGains(m, context.industry)
  if (outsideGains) facts.push({ label: 'Net / operating margin', value: `${number(m.netMarginTTM!)}% / ${number(m.operatingMarginTTM!)}%` })
  const years = lastYears(m.peAnnualSeries, 5).filter(v => v > 0)
  if (years.length >= 4 && pe !== null && pe > 0) {
    const below = years.filter(v => v < pe).length
    const share = below / years.length
    const comparison = below === 0 ? 'lower than in all' : `higher than in ${below === years.length ? 'all' : below}`
    facts.push({ label: 'P/E in earlier years', value: `${times(Math.min(...years))} to ${times(Math.max(...years))}` })
    const grade = share <= 0.25 ? 'cheap' : share >= 0.75 ? 'expensive' : 'fair'
    if (!outsideGains || grade === 'expensive') return {
      grade,
      detail: `P/E ${pe.toFixed(0)}× · above ${below} of last ${years.length} years`,
      reason: `P/E ${pe.toFixed(0)}× is ${comparison} of the last ${years.length} ${years.length < 5 ? 'profitable ' : ''}years`,
      facts
    }
  }
  const gains = outsideGains
    ? `Net margin ${number(m.netMarginTTM!)}% is far above operating margin ${number(m.operatingMarginTTM!)}%: gains outside the business make the P/E look low`
    : ''
  if (forwardPE === null || forwardPE <= 0) return { grade: 'none', detail: '—', reason: gains || 'No P/E from Finnhub', facts }
  return {
    grade: forwardPE < 13 ? 'cheap' : forwardPE > 25 ? 'expensive' : 'fair',
    detail: `Fwd P/E ${forwardPE.toFixed(0)}×`,
    reason: gains
      ? `${gains}. Forward P/E ${forwardPE.toFixed(0)}× (cheap below 13, expensive above 25)`
      : `Forward P/E ${forwardPE.toFixed(0)}× (cheap below 13, expensive above 25). Too few years to compare with`,
    facts
  }
}

interface OwnPart { label: string; short: string; shown: string; points: number }

const HEALTH_POINTS: Record<Exclude<HealthGrade, 'none'>, [string, number]> = { healthy: ['healthy', 25], ok: ['OK', 15], weak: ['weak', 0] }

function ownParts(m: StockMetrics, context: ScoreContext): OwnPart[] {
  const loss = hasLoss(m)
  const parts: OwnPart[] = []
  const add = (label: string, short: string, shown: string, points: number) => parts.push({ label, short, shown, points })
  const multiplePoints = (v: number) => v < 15 ? 25 : v < 25 ? 15 : 5

  if (loss || (m.forwardPE !== null && m.forwardPE <= 0)) add('Forward P/E', 'P/E', 'loss', 0)
  else if (m.forwardPE !== null) add('Forward P/E', 'P/E', `${m.forwardPE.toFixed(0)}×`, multiplePoints(m.forwardPE))

  if (!isFinancial(context.industry)) {
    const latestCashMargin = lastYears(m.fcfMarginSeries, 1)[0]
    const burnsCash = m.pfcfTTM !== null ? m.pfcfTTM <= 0 : latestCashMargin !== undefined && latestCashMargin < 0
    if (burnsCash) add('P/FCF', 'P/FCF', 'burns cash', 0)
    else if (m.pfcfTTM !== null) add('P/FCF', 'P/FCF', `${m.pfcfTTM.toFixed(0)}×`, multiplePoints(m.pfcfTTM))
  }

  if (m.roeTTM !== null) {
    const negativeEquity = m.debtToEquity !== null && m.debtToEquity < 0
    // Buybacks and debt shrink equity, which inflates the return on it.
    const smallEquity = m.roeTTM > 60 || (!isFinancial(context.industry) && m.debtToEquity !== null && m.debtToEquity > 2)
    const points = loss || negativeEquity || m.roeTTM <= 0 ? 0 : m.roeTTM > 20 ? 25 : m.roeTTM > 10 ? 18 : 10
    add('ROE', 'ROE', `${m.roeTTM.toFixed(0)}%${smallEquity && points === 25 ? ' (small equity)' : ''}`, smallEquity ? Math.min(points, 18) : points)
  }

  const health = computeBalanceSheetScore(m, context).grade
  if (health !== 'none') add('Balance sheet', 'Balance sheet', ...HEALTH_POINTS[health])
  return parts
}

/** Assignment Conviction Score (Wheel): "Would I want to own this company?" Up to four parts of 25 points, averaged. */
export function computeAssignmentConvictionScore(m: StockMetrics, context: ScoreContext = {}): Score<ConvictionGrade> {
  const parts = ownParts(m, context)
  const facts = parts.map(({ label, shown, points }) => ({ label, value: `${shown}: ${points} of 25 points` }))
  const detail = joinKnown(parts.map(({ short, shown }) => `${short} ${shown}`))
  if (parts.length < 2) return { grade: 'none', detail, reason: 'Too little data from Finnhub', facts }

  const average = parts.reduce((sum, { points }) => sum + points, 0) / parts.length
  const weakest = parts.reduce((worst, part) => part.points < worst.points ? part : worst)
  const weakestName = /^[A-Z][a-z]/.test(weakest.label) ? weakest.label.charAt(0).toLowerCase() + weakest.label.slice(1) : weakest.label
  return {
    grade: average >= 18 ? 'safe' : average >= 10 ? 'caution' : 'avoid',
    detail,
    reason: `${number(average)} of 25 points on average${weakest.points < 25 ? `. Weakest: ${weakestName}` : ''}`,
    facts
  }
}
