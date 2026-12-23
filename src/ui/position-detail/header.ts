// The top of the detail panel: company, momentum and scores.

import type { StockMetrics, CompanyProfile } from '../../types/integrations.js'
import {
    computePreTradeRiskScore,
    computeAssignmentConvictionScore,
    computeBalanceSheetScore,
    computeValuationScore,
    type HealthGrade,
    type ValuationGrade
} from '../../calculations/stock-scores.js'
import { attachScorePillTooltip, el, fmtPct, txt } from './dom'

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

export function renderScorePills(scoresEl: HTMLElement, metrics: StockMetrics): void {
  const aiSlot = scoresEl.querySelector<HTMLElement>(':scope > [data-role="ai-read"]')
  scoresEl.textContent = ''

  // 1. Momentum Traffic Light — individual colored period dots
  scoresEl.appendChild(buildMomentumDots(metrics))

  // AI verdict first among the pills, right before Risk (the same element, so a pending read survives)
  if (aiSlot) scoresEl.appendChild(aiSlot)

  // 2. Pre-trade Risk Score
  const risk = computePreTradeRiskScore(metrics)
  const riskEmoji = risk.grade === 'green' ? '🟢' : risk.grade === 'yellow' ? '🟡' : '🔴'
  const riskCls = risk.grade === 'green' ? 'pdp-score-pill pdp-score-pill--bull pdp-score-pill--risk'
    : risk.grade === 'yellow' ? 'pdp-score-pill pdp-score-pill--neut pdp-score-pill--risk'
    : 'pdp-score-pill pdp-score-pill--bear pdp-score-pill--risk'
  const riskPill = el('span', riskCls)
  riskPill.appendChild(txt(`${riskEmoji} Risk`))
  scoresEl.appendChild(riskPill)
  attachScorePillTooltip(
    riskPill,
    'Pre-trade Risk Score',
    'Traffic light combining market sensitivity, realized volatility and short-term momentum. Helps identify when selling new premium is too dangerous.',
    [
      { label: 'Beta', value: 'Market sensitivity vs S&P 500. Values > 1.5 flag elevated systemic risk.' },
      { label: 'HV30 (3-Month Realized Vol)', value: 'Annualized historical volatility from 3MonthADReturnStd. Values > 50% = extreme.' },
      { label: '5D Return', value: 'Recent short-term price momentum. Drop < −3% is a yellow flag.' },
      { label: '52W Return', value: 'Long-term trend direction. Confirms short-term drop is a downtrend.' },
    ],
    [
      { label: '🔴 Red', value: 'Beta > 1.5, or HV30 > 50%, or 5D < −5% AND 52W < −15%' },
      { label: '🟡 Yellow', value: 'Beta > 1.2, or HV30 > 30%, or 5D < −3%' },
      { label: '🟢 Green', value: 'All inputs within safe thresholds' },
    ]
  )

  // 3. Assignment Conviction Score ("Own?" — Wheel traders)
  const conviction = computeAssignmentConvictionScore(metrics)
  const convEmoji = conviction.grade === 'safe' ? '✅' : conviction.grade === 'caution' ? '⚠️' : '❌'
  const convCls = conviction.grade === 'safe' ? 'pdp-score-pill pdp-score-pill--bull'
    : conviction.grade === 'caution' ? 'pdp-score-pill pdp-score-pill--neut'
    : 'pdp-score-pill pdp-score-pill--bear'
  const convPill = el('span', convCls)
  convPill.appendChild(txt(`${convEmoji} Own?`))
  scoresEl.appendChild(convPill)
  attachScorePillTooltip(
    convPill,
    'Assignment Conviction Score (Wheel)',
    'Answers: "Would I be comfortable owning this stock at this strike?" Designed for Wheel strategy traders evaluating cash-secured puts and potential assignment.',
    [
      { label: 'Forward P/E', value: 'Forward Price-to-Earnings ratio. < 15 = attractive, > 25 = stretched.' },
      { label: 'P/FCF (TTM)', value: 'Price-to-Free-Cash-Flow. < 15 = strong cash generation, > 25 = expensive.' },
      { label: 'Current Ratio', value: 'Current assets / current liabilities. ≥ 2.0 = strong liquidity.' },
      { label: 'Debt / Equity', value: 'Total debt / total equity (annual). < 0.5 = conservative leverage.' },
      { label: 'ROE (TTM)', value: 'Return on Equity, trailing 12 months. > 20% = excellent capital efficiency.' },
    ],
    [
      { label: '✅ Safe', value: 'Normalized score ≥ 18 — strong fundamentals for assignment' },
      { label: '⚠️ Caution', value: 'Normalized score 11–17 — mixed signals, review carefully' },
      { label: '❌ Avoid', value: 'Normalized score < 11 — significant fundamental risk' },
    ]
  )

  // 4. Balance Sheet health
  const health = computeBalanceSheetScore(metrics)
  const healthConfig: Record<HealthGrade, { label: string; cls: string }> = {
    healthy: { label: '✅ Balance Sheet', cls: 'pdp-score-pill pdp-score-pill--bull' },
    ok: { label: '⚠️ Balance Sheet', cls: 'pdp-score-pill pdp-score-pill--neut' },
    weak: { label: '❌ Balance Sheet', cls: 'pdp-score-pill pdp-score-pill--bear' },
  }
  const healthPill = el('span', healthConfig[health.grade].cls)
  healthPill.appendChild(txt(healthConfig[health.grade].label))
  scoresEl.appendChild(healthPill)
  attachScorePillTooltip(
    healthPill,
    'Balance Sheet Health',
    'Assesses the financial strength and solvency of the company. Weak balance sheets increase assignment risk in Wheel strategies.',
    [
      { label: 'Current Ratio', value: 'Current assets ÷ current liabilities. ≥ 1.5 = healthy, < 1.0 = weak.' },
      { label: 'Debt / Equity Ratio', value: 'Total debt ÷ total equity (annual). < 0.5 = healthy, > 2.0 = leveraged.' },
      { label: 'Interest Coverage', value: 'EBIT ÷ interest expense. > 5× = strong, near 1× = at risk.' },
    ],
    [
      { label: '✅ Healthy', value: 'Current Ratio ≥ 1.5 AND D/E < 0.5 AND Interest Coverage > 5×' },
      { label: '⚠️ OK', value: 'No critical weakness detected but not all metrics are strong' },
      { label: '❌ Weak', value: 'Current Ratio < 1.0 OR Debt/Equity > 2.0' },
    ]
  )

  // 5. Valuation
  const valuation = computeValuationScore(metrics)
  const valConfig: Record<ValuationGrade, { label: string; cls: string }> = {
    cheap: { label: '💚 Cheap', cls: 'pdp-score-pill pdp-score-pill--bull' },
    fair: { label: '🟡 Fair Value', cls: 'pdp-score-pill pdp-score-pill--neut' },
    expensive: { label: '🔴 Expensive', cls: 'pdp-score-pill pdp-score-pill--bear' },
  }
  const valPill = el('span', valConfig[valuation.grade].cls)
  valPill.appendChild(txt(valConfig[valuation.grade].label))
  scoresEl.appendChild(valPill)
  attachScorePillTooltip(
    valPill,
    'Valuation Score',
    'Uses the historical P/E percentile rank (5-year range) when available, otherwise falls back to Forward P/E. Lower percentile = historically cheap.',
    [
      { label: 'P/E TTM', value: 'Trailing 12-month Price-to-Earnings ratio.' },
      { label: 'Forward P/E', value: 'Next 12-month consensus P/E estimate.' },
      { label: 'Historical Percentile', value: 'Where current P/E sits in the 5-year annual P/E range (preferred method).' },
    ],
    [
      { label: '💚 Cheap', value: 'P/E ≤ 25th percentile of 5-year range, or Fwd P/E < 13×' },
      { label: '🟡 Fair Value', value: 'P/E between 25th and 75th percentile, or Fwd P/E 13–25×' },
      { label: '🔴 Expensive', value: 'P/E ≥ 75th percentile of 5-year range, or Fwd P/E > 25×' },
    ]
  )
}
