// The detail panel below a table row: its frame, loading its data, and filling its columns.

import type { CompanyProfile, SignalsData, StockMetrics } from '../../types/integrations.js'
import { renderTradeBreakdownColumn, type BreakdownTrade } from '../tables/trade-breakdown-column.js'
import type { PositionDetailPanelContext } from './context'
import { el, hideScoreTooltip, txt } from './dom'
import { renderAIRead, renderAskCoachButton } from './ai-read'
import { renderFundamentalsColumn, type CardPrice } from './fundamentals'
import { renderPosition } from './position'
import { renderDividendCard } from './dividends'
import { renderSignalsColumn } from './signals'
import { renderNewsColumn } from './news'
import { createShareButton } from '../community/share-button'
import { renderProfileHeader, renderScorePills, type BadgeInputs } from './header'
import { todayISO } from '@utils/dates'

export function buildRowsWithDetail(
  trades: Record<string, unknown>[],
  expandedId: string | null
): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = []
  for (const trade of trades) {
    rows.push(trade)
    if (expandedId !== null && trade.id === expandedId) {
      rows.push({ _isDetailRow: true, _parentTrade: trade })
    }
  }
  return rows
}

export interface PanelSkeletonOptions {
  threeCol?: boolean
  tradeBreakdown?: boolean
}

export function buildPanelSkeleton(ticker: string, opts: PanelSkeletonOptions = {}): HTMLElement {
  const { threeCol = false, tradeBreakdown = false } = opts
  const panel = el('div', 'position-detail-panel')

  const header = el('div', 'pdp-header')
  const identity = el('div', 'pdp-header-identity')
  identity.dataset.role = 'identity'
  const tickerSpan = el('span', 'pdp-header-ticker')
  tickerSpan.appendChild(txt(ticker))
  identity.appendChild(tickerSpan)
  const scores = el('div', 'pdp-header-scores')
  scores.dataset.role = 'scores'
  // The AI verdict sits in the score row, next to Risk / Own?; renderScorePills keeps it in place.
  const aiRead = el('span', 'pdp-header-ai')
  aiRead.dataset.role = 'ai-read'
  scores.appendChild(aiRead)
  const actions = el('div', 'pdp-header-actions')
  actions.dataset.role = 'ai-actions'
  header.appendChild(identity)
  header.appendChild(scores)
  header.appendChild(actions)

  const fundCol = el('div', 'pdp-fund-col')
  const fundCard = el('div', 'pdp-card')
  fundCard.dataset.role = 'fundamentals'
  const fundLoading = el('div', 'pdp-loading')
  fundLoading.appendChild(txt('Loading…'))
  fundCard.appendChild(fundLoading)
  fundCol.appendChild(fundCard)

  const sigCol = el('div', 'pdp-signals-col')
  const sigCard = el('div', 'pdp-card')
  sigCard.dataset.role = 'signals'
  const sigLoading = el('div', 'pdp-loading')
  sigLoading.appendChild(txt('Loading…'))
  sigCard.appendChild(sigLoading)
  sigCol.appendChild(sigCard)

  panel.appendChild(header)

  if (tradeBreakdown) {
    const position = el('div', 'pdp-card pdp-position')
    position.dataset.role = 'position'
    panel.appendChild(position)
    const dividends = el('div', 'pdp-card pdp-dividends')
    dividends.dataset.role = 'dividends'
    panel.appendChild(dividends)
    const tbCol = el('div', 'pdp-trade-col')
    const tbCard = el('div', 'pdp-card')
    tbCard.dataset.role = 'trade-breakdown'
    tbCol.appendChild(tbCard)
    panel.appendChild(tbCol)
  }

  panel.appendChild(sigCol)
  panel.appendChild(fundCol)

  if (threeCol) {
    const newsCol = el('div', 'pdp-news-col')
    const newsCard = el('div', 'pdp-card')
    newsCard.dataset.role = 'news'
    const newsLoading = el('div', 'pdp-loading')
    newsLoading.appendChild(txt('Loading…'))
    newsCard.appendChild(newsLoading)
    newsCol.appendChild(newsCard)
    panel.appendChild(newsCol)
  }

  return panel
}

/** The newest price the app holds. Finnhub prices past their lifetime are not used. */
function knownPrice(context: PositionDetailPanelContext, ticker: string): CardPrice | null {
  const schwab = context.schwab?.quoteCache?.get(ticker)
  if (schwab) return { price: schwab.price, at: schwab.capturedAt }
  const cached = context.getCachedQuote?.(ticker)?.value
  const price = Number(cached?.price)
  return price > 0 ? { price, at: cached?.fetchedAt ?? null } : null
}

const industryOf = (context: PositionDetailPanelContext, ticker: string): string | null => {
  const profile = context.profileCache.get(ticker)
  return profile && profile !== 'loading' && profile !== 'error' ? profile.industry : null
}

/** What the badges need besides the metrics. The strike and the expiration count only while the position is open. */
function badgeInputs(
  context: PositionDetailPanelContext,
  ticker: string,
  trade: Record<string, unknown> | null,
  strike: number | null,
  price: number | null
): BadgeInputs {
  const industry = industryOf(context, ticker)
  if (!trade || context.isClosedStatus?.(trade.status)) return { industry }
  const earnings = context.earningsMap?.get(ticker)?.date
  const expiration = typeof trade.expirationDate === 'string' ? trade.expirationDate : ''
  const inLife = earnings && earnings >= todayISO(context.currentDate ?? new Date()) && earnings <= expiration
  return { industry, strike, price, earningsBeforeExpiration: inLife ? earnings : null }
}

export function triggerDataFetch(
  context: PositionDetailPanelContext,
  ticker: string,
  panelEl: HTMLElement,
  activeStrike: number | null,
  threeCol = false,
  trade: Record<string, unknown> | null = null
): void {
  const fundCard = panelEl.querySelector('[data-role="fundamentals"]') as HTMLElement | null
  const sigCard = panelEl.querySelector('[data-role="signals"]') as HTMLElement | null
  const newsCard = threeCol ? panelEl.querySelector('[data-role="news"]') as HTMLElement | null : null
  const identityEl = panelEl.querySelector('[data-role="identity"]') as HTMLElement | null
  const scoresEl = panelEl.querySelector('[data-role="scores"]') as HTMLElement | null

  const positionEl = panelEl.querySelector('[data-role="position"]') as HTMLElement | null
  let quote = knownPrice(context, ticker)

  function renderSignals(signals: SignalsData): void {
    if (!sigCard) return
    const earned = context.earningsCache.get(ticker)
    const earnings = (earned && earned !== 'loading' && earned !== 'error') ? earned : null
    renderSignalsColumn(sigCard, signals, earnings, { skipNews: threeCol, skipInsiders: threeCol })
    if (threeCol && newsCard) renderNewsColumn(newsCard, signals)
  }

  // Async results only paint panels that are still on screen. The synchronous cached path below
  // calls renderSignals directly: the grid attaches the panel only after init returns, so it is
  // not connected yet (which used to leave cached signals stuck on "Loading…").
  function reRenderSignals(signals: SignalsData): void {
    if (sigCard?.isConnected) renderSignals(signals)
  }

  function paintMetrics(metrics: StockMetrics): void {
    if (fundCard) renderFundamentalsColumn(fundCard, metrics, quote, activeStrike, industryOf(context, ticker))
    if (scoresEl) renderScorePills(scoresEl, metrics, badgeInputs(context, ticker, trade, activeStrike, quote?.price ?? null))
  }

  function repaintMetrics(): void {
    const metrics = context.metricsCache.get(ticker)
    if (metrics && metrics !== 'loading' && metrics !== 'error') paintMetrics(metrics)
  }

  // ── Position and price ────────────────────────────────────
  const paintPosition = () => {
    if (positionEl && trade) renderPosition(positionEl, context, ticker, trade, quote?.price ?? null)
  }
  paintPosition()
  if (!quote) {
    // Without a price the card still shows everything else, and the table reports the failure.
    context.getCurrentPrice?.(ticker).then(({ price, fetchedAt }) => {
      if (!panelEl.isConnected) return
      quote = { price, at: fetchedAt ?? null }
      paintPosition()
      repaintMetrics()
    }).catch(() => {})
  }

  /** The industry decides how a company is rated, so its figures are drawn again once it is known. */
  function paintProfile(profile: CompanyProfile): void {
    if (identityEl) renderProfileHeader(identityEl, ticker, profile)
    repaintMetrics()
  }

  // ── Fundamentals (metrics) ────────────────────────────────
  const cachedMetrics = context.metricsCache.get(ticker)
  if (cachedMetrics && cachedMetrics !== 'loading' && cachedMetrics !== 'error') {
    paintMetrics(cachedMetrics)
  } else if (cachedMetrics === 'loading') {
    context.metricsPromiseMap.get(ticker)?.then(data => {
      if (panelEl.isConnected && data) paintMetrics(data)
    })
  } else {
    context.metricsCache.set(ticker, 'loading')
    const promise = context.fetchStockMetrics(ticker)
    context.metricsPromiseMap.set(ticker, promise)
    promise.then(data => {
      context.metricsPromiseMap.delete(ticker)
      if (data) {
        context.metricsCache.set(ticker, data)
        if (panelEl.isConnected) paintMetrics(data)
      } else {
        context.metricsCache.set(ticker, 'error')
        if (fundCard?.isConnected) {
          fundCard.textContent = ''
          const errEl = el('div', 'pdp-error')
          errEl.appendChild(txt('Unavailable'))
          fundCard.appendChild(errEl)
        }
      }
    })
  }

  // ── Signals ───────────────────────────────────────────────
  const cachedSignals = context.signalsCache.get(ticker)
  if (cachedSignals && cachedSignals !== 'loading' && cachedSignals !== 'error') {
    renderSignals(cachedSignals)
  } else if (cachedSignals === 'loading') {
    context.signalsPromiseMap.get(ticker)?.then(data => {
      if (sigCard?.isConnected && data) reRenderSignals(data)
    })
  } else {
    context.signalsCache.set(ticker, 'loading')
    const promise = context.fetchSignalsData(ticker)
    context.signalsPromiseMap.set(ticker, promise)
    promise.then(data => {
      context.signalsPromiseMap.delete(ticker)
      if (data) {
        context.signalsCache.set(ticker, data)
        if (sigCard?.isConnected) reRenderSignals(data)
      } else {
        context.signalsCache.set(ticker, 'error')
        if (sigCard?.isConnected) {
          sigCard.textContent = ''
          const errEl = el('div', 'pdp-error')
          errEl.appendChild(txt('Unavailable'))
          sigCard.appendChild(errEl)
        }
      }
    })
  }

  // ── Company profile ───────────────────────────────────────
  const cachedProfile = context.profileCache.get(ticker)
  if (cachedProfile && cachedProfile !== 'loading' && cachedProfile !== 'error') {
    paintProfile(cachedProfile)
  } else if (cachedProfile === 'loading') {
    context.profilePromiseMap.get(ticker)?.then(data => {
      if (identityEl?.isConnected && data) paintProfile(data)
    })
  } else {
    context.profileCache.set(ticker, 'loading')
    const promise = context.fetchCompanyProfile(ticker)
    context.profilePromiseMap.set(ticker, promise)
    promise.then(data => {
      context.profilePromiseMap.delete(ticker)
      if (data) {
        context.profileCache.set(ticker, data)
        if (identityEl?.isConnected) paintProfile(data)
      } else {
        context.profileCache.set(ticker, 'error')
      }
    })
  }

  // ── Earnings surprises ────────────────────────────────────
  const cachedEarnings = context.earningsCache.get(ticker)
  if (cachedEarnings && cachedEarnings !== 'loading' && cachedEarnings !== 'error') {
    const cs = context.signalsCache.get(ticker)
    if (cs && cs !== 'loading' && cs !== 'error' && sigCard?.isConnected) {
      reRenderSignals(cs)
    }
  } else if (cachedEarnings === 'loading') {
    context.earningsPromiseMap.get(ticker)?.then(data => {
      if (!data || !sigCard?.isConnected) return
      const cs = context.signalsCache.get(ticker)
      if (cs && cs !== 'loading' && cs !== 'error') reRenderSignals(cs)
    })
  } else {
    context.earningsCache.set(ticker, 'loading')
    const promise = context.fetchEarningsSurprise(ticker)
    context.earningsPromiseMap.set(ticker, promise)
    promise.then(data => {
      context.earningsPromiseMap.delete(ticker)
      const result = data ?? 'error'
      context.earningsCache.set(ticker, result)
      if (data && sigCard?.isConnected) {
        const cs = context.signalsCache.get(ticker)
        if (cs && cs !== 'loading' && cs !== 'error') reRenderSignals(cs)
      }
    })
  }
}

export function createPositionDetailPanelRenderer(
  context: PositionDetailPanelContext,
  opts: { threeCol?: boolean; tradeBreakdown?: boolean } = {}
) {
  const { threeCol = false, tradeBreakdown = false } = opts
  return class {
    private container!: HTMLElement
    private ro: ResizeObserver | null = null

    init(params: { node: { data: Record<string, unknown>; rowHeight?: number; setRowHeight(h: number): void }; api: { onRowHeightChanged(): void } }) {
      const trade = params.node.data._parentTrade as Record<string, unknown>
      const ticker = String(trade.ticker ?? '').toUpperCase()
      this.container = buildPanelSkeleton(ticker, { threeCol, tradeBreakdown })
      this.container.setAttribute('role', 'gridcell')
      const activeStrike = typeof trade.activeStrikePrice === 'number'
        ? trade.activeStrikePrice
        : (typeof trade.strikePrice === 'number' ? trade.strikePrice : null)
      triggerDataFetch(context, ticker, this.container, activeStrike, threeCol, trade)
      renderAskCoachButton(this.container, context, { ticker, trade })
      if (context.shareTrade) {
        this.container.querySelector('[data-role="ai-actions"]')?.append(createShareButton(`Share this ${ticker} trade`, () => context.shareTrade?.(trade)))
      }
      renderAIRead(this.container, context, { ticker, trade })

      if (tradeBreakdown) {
        const dividendCard = this.container.querySelector('[data-role="dividends"]') as HTMLElement | null
        if (dividendCard) renderDividendCard(dividendCard, context, trade)
        const tbCard = this.container.querySelector('[data-role="trade-breakdown"]') as HTMLElement | null
        if (tbCard) {
          renderTradeBreakdownColumn(tbCard, trade as BreakdownTrade, {
            formatCurrency: (v: unknown) => context.formatCurrency(v),
            formatDate: (v: unknown) => context.formatDate(v)
          })
        }
      }

      // Auto-size row height to actual rendered content.
      // The panel has no fixed height (min-height only), so offsetHeight = actual content height.
      this.ro = new ResizeObserver((entries) => {
        const h = entries[0]?.contentRect.height ?? this.container.offsetHeight
        if (h > 0) {
          params.node.setRowHeight(Math.ceil(h))
          params.api.onRowHeightChanged()
        }
      })
      this.ro.observe(this.container)
    }

    getGui(): HTMLElement {
      return this.container
    }

    destroy(): void {
      this.ro?.disconnect()
      hideScoreTooltip()
    }
  }
}
