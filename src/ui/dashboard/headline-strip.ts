// src/ui/dashboard/headline-strip.ts — headline numbers (Total P&L, Realized, capital at
// risk, Θ/day). Uses the .call(this, …) delegation pattern.

import { computePortfolioGreeks, type PortfolioGreeksContext } from './portfolio-greeks.js'
import type { Stats } from '@types-gl/stats'

type HeadlineContext = PortfolioGreeksContext

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] as string))
}

function signClass(v: number): string {
    return v > 0 ? 'rv-pos' : v < 0 ? 'rv-neg' : 'rv'
}

export function renderHeadlineStrip(this: HeadlineContext, stats: Stats): void {
    const root = document.getElementById('headline-strip')
    if (!root) return

    const money = (v: number, signed = false) => escapeHtml(this.formatCurrency(v, { signed, decimals: 0 }))
    const total = stats.realizedPL + stats.unrealizedPL
    const coverage = stats.unrealizedQuoteCoverage ?? { marked: 0, total: 0 }
    const unquoted = coverage.total - coverage.marked
    const isEstimate = unquoted > 0
    const totalNote = isEstimate
        ? `incl. ${money(stats.unrealizedPL, true)} unrealized: ${unquoted} of ${coverage.total} open positions have no quote and are not marked to market`
        : 'all open positions marked to market'
    const greeks = computePortfolioGreeks.call(this, stats)
    const theta = greeks ? greeks.thetaPerDay : null

    const cell = (label: string, value: string, cls: string, note: string, estimate = false) => `
      <div class="headline-cell${estimate ? ' is-estimate' : ''}">
        <span class="headline-label">${escapeHtml(label)}${estimate ? ' <span class="estimate-tag">Estimate</span>' : ''}</span>
        <span class="headline-value ${cls}">${value}</span>
        <span class="headline-note">${escapeHtml(note)}</span>
      </div>`

    root.innerHTML =
        cell('Total P&L', money(total, true), signClass(total), totalNote, isEstimate) +
        cell('Realized', money(stats.realizedPL, true), signClass(stats.realizedPL), stats.dividendIncome
            ? `booked, incl. ${this.formatCurrency(stats.dividendIncome, { signed: true, decimals: 0 })} dividends`
            : 'booked, leg-level') +
        cell('Capital at risk', money(stats.collateralAtRisk), 'rv', `${stats.activePositions} active positions${stats.unlimitedRiskPositions > 0 ? `, ${stats.unlimitedRiskPositions} without a risk limit not counted` : ''}`) +
        cell('Θ / day', theta === null ? '—' : money(theta, true), theta === null ? 'rv' : signClass(theta), 'estimated, flat-IV model')
}
