// The top of the detail panel: company, momentum and scores.

import type { StockMetrics, CompanyProfile } from '../../types/integrations.js'
import {
    computePreTradeRiskScore,
    computeAssignmentConvictionScore,
    computeBalanceSheetScore,
    computeValuationScore,
    type ConvictionGrade,
    type HealthGrade,
    type RiskTrafficLight,
    type Score,
    type ScoreContext,
    type ScoreFact,
    type ValuationGrade
} from '../../calculations/stock-scores.js'
import { attachScorePillTooltip, el, fmtPct, hideScoreTooltip, txt } from './dom'

export function renderProfileHeader(identityEl: HTMLElement, ticker: string, profile: CompanyProfile): void {
  identityEl.textContent = ''
  if (profile.logo) {
    const img = document.createElement('img')
    img.src = profile.logo
    img.className = 'pdp-company-logo'
    img.alt = ''
    img.width = 20
    img.height = 20
    // Silently remove the logo if the URL fails (prevents bubbling error event → window)
    img.onerror = () => img.remove()
    identityEl.appendChild(img)
  }
  const nameSpan = el('span', 'pdp-company-name')
  nameSpan.appendChild(txt(profile.name || ticker))
  identityEl.appendChild(nameSpan)
  if (profile.industry) {
    const badge = el('span', 'pdp-industry-badge')
    badge.appendChild(txt(profile.industry))
    identityEl.appendChild(badge)
  }
}

/** Momentum Traffic Light: three colored dots — 5D · 13W · 52W with return % labels. */
function buildMomentumDots(metrics: StockMetrics): HTMLElement {
  const wrap = el('span', 'pdp-momentum-dots')
  const periods: [string, number | null][] = [
    ['5D', metrics.return5Day],
    ['13W', metrics.return13Week],
    ['52W', metrics.return52Week],
  ]
  let hasAny = false
  for (const [label, val] of periods) {
    if (val === null) continue
    hasAny = true
    const item = el('span', 'pdp-momentum-item')
    const dot = el('span', val > 0 ? 'pdp-momentum-dot pdp-momentum-dot--pos'
      : val < 0 ? 'pdp-momentum-dot pdp-momentum-dot--neg'
      : 'pdp-momentum-dot pdp-momentum-dot--neut')
    const lbl = el('span', 'pdp-momentum-label')
    lbl.appendChild(txt(`${label}: ${fmtPct(val, true)}`))
    item.appendChild(dot)
    item.appendChild(lbl)
    wrap.appendChild(item)
  }
  if (!hasAny) {
    const lbl = el('span', 'pdp-momentum-label')
    lbl.appendChild(txt('Momentum: —'))
    wrap.appendChild(lbl)
  }
  return wrap
}

/** What the badges use besides the company's figures. */
export interface BadgeInputs extends ScoreContext {
  price?: number | null
  /** Strike of the open position. */
  strike?: number | null
}

type Tone = 'bull' | 'neut' | 'bear'
interface Badge {
  text: string
  tone: Tone
  title: string
  question: string
  score: Score<string>
  limits: ScoreFact[]
  extraClass?: string
}

const NOTE = 'Rules of thumb on Finnhub data, not a prediction or advice.'

function riskBadge(metrics: StockMetrics, inputs: BadgeInputs): Badge {
  const score = computePreTradeRiskScore(metrics, inputs)
  const looks: Record<RiskTrafficLight, [string, Tone]> = {
    green: ['🟢 Risk', 'bull'], yellow: ['🟡 Risk', 'neut'], red: ['🔴 Risk', 'bear'], none: ['⚪ Risk: no data', 'neut']
  }
  const [text, tone] = looks[score.grade]
  return {
    text, tone, score, extraClass: 'pdp-score-pill--risk',
    title: 'Pre-trade Risk Score',
    question: 'How rough could the ride be if you sell premium now?',
    limits: [
      { label: '🔴 Red', value: 'Beta > 1.5, or volatility > 50%, or 13 weeks < −30%, or 5 days < −5% with 52 weeks < −15%' },
      { label: '🟡 Yellow', value: 'Beta > 1.2, or volatility > 30%, or 13 weeks < −15%, or 5 days < −3% or > +8%, or earnings before expiration' },
      { label: '🟢 Green', value: 'None of these' }
    ]
  }
}

function ownBadge(metrics: StockMetrics, inputs: BadgeInputs): Badge {
  const score = computeAssignmentConvictionScore(metrics, inputs)
  const looks: Record<ConvictionGrade, [string, Tone]> = {
    safe: ['✅ Own?', 'bull'], caution: ['⚠️ Own?', 'neut'], avoid: ['❌ Own?', 'bear'], none: ['⚪ Own?: no data', 'neut']
  }
  const [text, tone] = looks[score.grade]
  return {
    text, tone, title: 'Assignment Conviction Score (Wheel)',
    question: 'If you were assigned, is this a company you would be glad to own?',
    score: { ...score, facts: [...score.facts, ...strikeFact(inputs)] },
    limits: [
      { label: '✅ Safe', value: '18 points or more on average' },
      { label: '⚠️ Caution', value: '10 to 18 points' },
      { label: '❌ Avoid', value: 'Less than 10 points' },
      { label: 'Points', value: 'P/E and P/FCF: below 15 = 25, below 25 = 15, else 5. ROE: above 20% = 25, above 10% = 18, above 0 = 10. Losses and cash burn = 0.' }
    ]
  }
}

/** Shown for information: the distance to the strike does not change the grade. */
function strikeFact({ price, strike }: BadgeInputs): ScoreFact[] {
  if (!price || !strike) return []
  const distance = (strike - price) / price * 100
  const place = Math.abs(distance) < 0.05 ? 'at the price' : `${fmtPct(Math.abs(distance))} ${distance < 0 ? 'below' : 'above'} the price`
  return [{ label: 'Your strike', value: `$${strike.toFixed(2)}, ${place}` }]
}

function balanceSheetBadge(metrics: StockMetrics, inputs: BadgeInputs): Badge {
  const score = computeBalanceSheetScore(metrics, inputs)
  const looks: Record<HealthGrade, [string, Tone]> = {
    healthy: ['✅ Balance Sheet', 'bull'], ok: ['⚠️ Balance Sheet', 'neut'], weak: ['❌ Balance Sheet', 'bear'], none: ['⚪ Balance Sheet: not rated', 'neut']
  }
  const [text, tone] = looks[score.grade]
  return {
    text, tone, score, title: 'Balance Sheet Health',
    question: 'Can the company pay its bills and its debts?',
    limits: [
      { label: '✅ Healthy', value: 'Current ratio ≥ 1.5, debt/equity < 0.5, interest coverage above 5× or unknown, no loss' },
      { label: '⚠️ OK', value: 'Anything between, or a weak ratio while profit covers the interest more than 5×' },
      { label: '❌ Weak', value: 'Current ratio < 1, debt/equity > 2 or negative equity, or interest coverage < 1.5× with real debt' }
    ]
  }
}

function valuationBadge(metrics: StockMetrics, inputs: BadgeInputs): Badge {
  const score = computeValuationScore(metrics, inputs)
  const looks: Record<ValuationGrade, [string, Tone]> = {
    cheap: ['💚 Cheap', 'bull'], fair: ['🟡 Fair Value', 'neut'], expensive: ['🔴 Expensive', 'bear'],
    none: [metrics.epsTTM !== null && metrics.epsTTM < 0 ? '⚪ No Earnings' : '⚪ Valuation: no data', 'neut']
  }
  const [text, tone] = looks[score.grade]
  return {
    text, tone, score, title: 'Valuation Score',
    question: 'Is the price low or high for what the company earns, compared with its own last 5 years? A low P/E can also mean that the market expects earnings to fall.',
    limits: [
      { label: '💚 Cheap', value: 'P/E higher than in at most a quarter of the last 5 years' },
      { label: '🟡 Fair Value', value: 'In between' },
      { label: '🔴 Expensive', value: 'P/E higher than in at least three quarters of them' },
      { label: 'Fewer than 4 years, or gains outside the business', value: 'Forward P/E: below 13 cheap, above 25 expensive' }
    ]
  }
}

function buildBadge({ text, tone, title, question, score, limits, extraClass }: Badge): HTMLElement {
  const pill = el('span', `pdp-score-pill pdp-score-pill--${tone}${extraClass ? ` ${extraClass}` : ''}`)
  pill.appendChild(txt(text))
  const grade = score.grade === 'none' ? 'not rated' : score.grade
  attachScorePillTooltip(pill, title, question, score.facts, limits, { reason: score.reason, note: NOTE })
  pill.setAttribute('aria-label', `${title}: ${grade}. ${score.reason}`)
  return pill
}

export function renderScorePills(scoresEl: HTMLElement, metrics: StockMetrics, inputs: BadgeInputs = {}): void {
  const aiSlot = scoresEl.querySelector<HTMLElement>(':scope > [data-role="ai-read"]')
  hideScoreTooltip()
  scoresEl.textContent = ''
  scoresEl.appendChild(buildMomentumDots(metrics))
  // AI verdict first among the pills, right before Risk (the same element, so a pending read survives)
  if (aiSlot) scoresEl.appendChild(aiSlot)
  for (const badge of [riskBadge(metrics, inputs), ownBadge(metrics, inputs), balanceSheetBadge(metrics, inputs), valuationBadge(metrics, inputs)]) {
    scoresEl.appendChild(buildBadge(badge))
  }
}
