// The watchlist: adding, editing and removing tickers, and its page.

import { showNotification } from './notifications.js'
import { createGrid, type GridApi } from './tables/ag-grid.js'
import { type PositionDetailPanelContext } from './position-detail/context.js'
import type { WatchlistEntry } from '../types/watchlist.js'
import type { DriftView } from '../types/ai.js'
import type { EarningsCalendarEntry, LiveQuote } from '../types/integrations.js'
import { buildGridOptions, primeTargetAlertQuotes, refreshTargetAlertRows } from './watchlist-table'
import type { SharedIdea } from '../community/shared-item'
import { dayText, wordingOf } from '../community/wording'
import { todayISO } from '@utils/dates'

export type WatchlistRow = Record<string, unknown>

export interface WatchlistContext extends PositionDetailPanelContext {
  watchlist: WatchlistEntry[]
  watchlistGridApi: GridApi<WatchlistRow> | null
  expandedWatchlistTicker: string | null
  trades: Record<string, unknown>[]
  currentView: string
  currentDate: Date
  /** Forces a full refetch of the watchlist's market research (Finnhub), ignoring cache TTLs. */
  recollectWatchlistData?(): Promise<void>
  getDriftMode?(): 'auto' | 'manual' | null
  checkWatchlistDrift?(mode: 'auto' | 'manual'): Promise<number>
  getWatchlistDrift?(ticker: string): DriftView | null
  /** The last Watchlist scan's suggested stars for a ticker (independent of the trader's rating). */
  getWatchlistScanVerdict?(ticker: string): { stars: number; quality: string; asOf: string } | null
  currentFileName: string | null
  earningsMap: Map<string, EarningsCalendarEntry>
  dividendMap: Map<string, import('../types/integrations.js').DividendCalendarEntry>
  saveToStorage(metadata?: Record<string, unknown>): void
  markUnsavedChanges(): void
  showView(viewName: string): void
  shareIdea?(ticker: string): void
  openTradesFilteredByTicker(ticker: unknown): void
  getCurrentPrice(ticker: string, opts?: { forceRefresh?: boolean; scope?: string; priority?: number }): Promise<LiveQuote>
  getQuoteChangePercent(quote: Record<string, unknown>): number | null
  fetchEarningsCalendar(tickers: string[], toDate: string): Promise<void>
  fetchDividendCalendar(from: string, to: string): Promise<import('../types/integrations.js').DividendCalendarEntry[]>
  isActiveStatus(status: unknown): boolean
  isWheelOrPmccTrade(trade: unknown): boolean
  isAssignmentTrade(trade: unknown): boolean
  hasNonExpiredOpenShortOptions(trade: unknown): boolean
}

const TICKER_PATTERN = /^[A-Z][A-Z0-9.\-]{0,9}$/

function persistWatchlist(this: WatchlistContext): void {
    // In this order: a mark set before saving would look like changes of an earlier visit.
    this.saveToStorage()
    this.markUnsavedChanges()
}

export function addToWatchlist(this: WatchlistContext, tickerInput: unknown): void {
    const rawInput = String(tickerInput ?? '')
    const rawTickers = rawInput.split(/[\s,]+/).filter(Boolean)
    if (rawTickers.length === 0) return

    let addedCount = 0
    for (const rawTicker of rawTickers) {
        const normalized = rawTicker.trim().toUpperCase()
        if (!TICKER_PATTERN.test(normalized)) {
            showNotification(`Invalid ticker format: ${normalized}`, 'error')
            continue
        }
        if (this.watchlist.some(entry => entry.ticker === normalized)) {
            showNotification(`${normalized} is already on the watchlist.`, 'info')
            continue
        }
        this.watchlist.push({
            ticker: normalized,
            rating: null,
            notes: '',
            addedDate: todayISO(this.currentDate)
        })
        addedCount++
    }

    if (addedCount > 0) {
        persistWatchlist.call(this)
        renderWatchlistView.call(this)
    }
}

/** Whether the notes hold exactly this idea, and not only a longer one that begins the same. */
const holdsIdea = (notes: string, body: string): boolean => notes.split(/^Shared idea, .*\n/m).slice(1)
    .some(text => `${text.trimEnd()}\n\n`.startsWith(`${body}\n\n`))

/** Adds an idea someone shared. Notes and a target price the user already has are kept. */
export function addIdeaToWatchlist(this: WatchlistContext, idea: SharedIdea): void {
    // A notes field that has the focus saves its text when it loses it, which would undo the change below.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const { title, facts, said } = wordingOf(idea)
    // An entry has no fields for the view and the setup, and a target price of the user's own may win.
    const body = [title, ...facts.map(({ label, value }) => `${label}: ${value}`), said?.text].filter(Boolean).join('\n')
    const today = todayISO(this.currentDate)
    const note = `Shared idea, ${dayText(today)}\n${body}`

    let entry = this.watchlist.find(candidate => candidate.ticker === idea.ticker)
    if (entry && holdsIdea(entry.notes, body)) {
        showNotification(`This idea is already in your notes for ${idea.ticker}.`, 'info')
        this.showView('watchlist')
        return
    }
    if (!entry) {
        entry = { ticker: idea.ticker, rating: null, notes: '', addedDate: today }
        this.watchlist.push(entry)
    }
    entry.notes = entry.notes.trim() ? `${entry.notes.trimEnd()}\n\n${note}` : note
    if (idea.target && entry.targetPrice == null) {
        entry.targetPrice = idea.target.price
        entry.targetDirection = idea.target.direction
    }
    persistWatchlist.call(this)
    this.showView('watchlist')
}

export function removeFromWatchlist(this: WatchlistContext, ticker: unknown): void {
    const normalized = String(ticker ?? '').trim().toUpperCase()
    const index = this.watchlist.findIndex(entry => entry.ticker === normalized)
    if (index === -1) return
    const [removed] = this.watchlist.splice(index, 1)
    if (this.expandedWatchlistTicker === normalized) this.expandedWatchlistTicker = null
    persistWatchlist.call(this)
    renderWatchlistView.call(this)
    showNotification(`${normalized} removed from watchlist.`, 'info', {
        action: {
            label: 'Undo',
            onClick: () => {
                if (!this.watchlist.some(entry => entry.ticker === removed.ticker)) {
                    this.watchlist.splice(Math.min(index, this.watchlist.length), 0, removed)
                    persistWatchlist.call(this)
                    if (this.currentView === 'watchlist') renderWatchlistView.call(this)
                }
            }
        }
    })
}

export function updateWatchlistEntry(
    this: WatchlistContext,
    ticker: unknown,
    patch: Partial<Pick<WatchlistEntry, 'rating' | 'notes' | 'tags' | 'targetPrice' | 'targetDirection'>>
): void {
    const normalized = String(ticker ?? '').trim().toUpperCase()
    const entry = this.watchlist.find(candidate => candidate.ticker === normalized)
    if (!entry) return
    if (patch.rating !== undefined) entry.rating = patch.rating
    if (patch.notes !== undefined) entry.notes = patch.notes
    if (patch.tags !== undefined) entry.tags = patch.tags
    if (patch.targetPrice !== undefined) entry.targetPrice = patch.targetPrice
    if (patch.targetDirection !== undefined) entry.targetDirection = patch.targetDirection
    persistWatchlist.call(this)
}

export function renderWatchlistView(this: WatchlistContext): void {
    const root = document.getElementById('watchlist-root')
    if (!root) return
    root.textContent = ''

    // ── Top bar: add form + refresh ──────────────────────────────
    const bar = document.createElement('div')
    bar.className = 'watchlist-bar'
    const form = document.createElement('form')
    form.className = 'watchlist-add-form'
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'form-control watchlist-add-input'
    input.placeholder = 'Enter ticker(s) (e.g. AAPL, MSFT)'
    input.setAttribute('aria-label', 'Tickers to add to watchlist')
    const addBtn = document.createElement('button')
    addBtn.type = 'submit'
    addBtn.className = 'btn btn--primary btn--sm'
    addBtn.innerHTML = '+ Add'
    form.append(input, addBtn)
    form.addEventListener('submit', (event) => {
        event.preventDefault()
        addToWatchlist.call(this, input.value)
        // A successful add re-renders `root` synchronously, replacing this
        // form/input with a fresh one — re-query the live input so both the
        // success and validation-failure paths clear/focus the right node.
        const liveInput = root.querySelector<HTMLInputElement>('.watchlist-add-input')
        if (liveInput) {
            liveInput.value = ''
            liveInput.focus()
        }
    })
    bar.appendChild(form)

    const refreshBtn = document.createElement('button')
    refreshBtn.type = 'button'
    refreshBtn.className = 'btn btn--secondary btn--sm'
    refreshBtn.textContent = '⟳ Refresh'
    refreshBtn.addEventListener('click', () => {
        this.watchlist.forEach(entry => this.finnhub?.cache?.delete?.(entry.ticker))
        renderWatchlistView.call(this)
    })
    bar.appendChild(refreshBtn)

    // Without a Finnhub key there is no research to collect, so the button would do nothing.
    if (this.finnhub?.apiKey && this.watchlist.length && this.recollectWatchlistData) {
        const recollectBtn = document.createElement('button')
        recollectBtn.type = 'button'
        recollectBtn.className = 'btn btn--secondary btn--sm watchlist-recollect'
        recollectBtn.textContent = 'Re-collect data'
        recollectBtn.title = 'Refetch prices, metrics, signals and earnings for every ticker, ignoring saved data (uses Finnhub requests)'
        recollectBtn.addEventListener('click', () => {
            recollectBtn.disabled = true
            void this.recollectWatchlistData?.().finally(() => { recollectBtn.disabled = false })
        })
        bar.appendChild(recollectBtn)
    }

    // Without JEV a thesis check is one LLM call per entry, so it only runs on request (G2: hidden without AI).
    if (this.getDriftMode?.() === 'manual' && this.watchlist.some(entry => entry.notes?.trim())) {
        const check = document.createElement('button')
        check.type = 'button'
        check.className = 'btn btn--sm btn--secondary watchlist-check-theses'
        check.textContent = 'Check theses'
        check.title = 'Ask your AI provider whether each thesis still fits today\'s data'
        check.addEventListener('click', () => {
            check.disabled = true
            void this.checkWatchlistDrift?.('manual').finally(() => {
                check.disabled = false
                refreshTargetAlertRows.call(this)
            })
        })
        bar.appendChild(check)
    }

    root.appendChild(bar)

    if (!this.watchlist.length) {
        const empty = document.createElement('div')
        empty.className = 'watchlist-empty-state'
        empty.innerHTML = `
            <div class="empty-icon">👀</div>
            <h2>Your Watchlist is empty</h2>
            <p class="chart-subtext">Add a ticker above to start tracking it.</p>
        `
        root.appendChild(empty)
        return
    }

    const gridWrap = document.createElement('div')
    gridWrap.className = 'table-container dashboard-grid-container'
    const gridRoot = document.createElement('div')
    gridRoot.id = 'watchlist-grid'
    gridRoot.className = 'dashboard-ag-grid ag-theme-quartz'
    gridRoot.setAttribute('aria-label', 'Watched tickers')
    gridWrap.appendChild(gridRoot)
    root.appendChild(gridWrap)

    if (this.watchlistGridApi) {
        this.watchlistGridApi.destroy()
        this.watchlistGridApi = null
    }
    requestAnimationFrame(() => {
        this.watchlistGridApi = createGrid<WatchlistRow>(gridRoot, buildGridOptions.call(this))
        primeTargetAlertQuotes.call(this)
    })

    // fetchEarningsCalendar is a bare fetch with no rate-limit queue or cache (unlike
    // getCurrentPrice), and renderWatchlistView re-runs on every rating/add/delete/undo.
    // Only fetch when at least one watched ticker isn't already recorded in earningsMap,
    // so rapid re-renders don't fire an uncached Finnhub call per click. Note: a ticker
    // with no upcoming earnings never lands in earningsMap, so it will keep re-triggering
    // this check on every render — acceptable residual refetch, not worth extra tracking state.
    if (this.finnhub?.apiKey && this.watchlist.length) {
        const tickers = this.watchlist.map(entry => entry.ticker)
        
        // Earnings
        const hasMissingEarnings = tickers.some(ticker => !this.earningsMap.has(ticker))
        if (hasMissingEarnings) {
            const toDate = todayISO(new Date(this.currentDate.getTime() + 90 * 86_400_000))
            void this.fetchEarningsCalendar(tickers, toDate).then(() => {
                if (this.currentView !== 'watchlist') return
                this.watchlistGridApi?.refreshCells({ columns: ['earnings'], force: true })
            }).catch(() => { /* stay '—' */ })
        }

        // Dividends
        const hasMissingDividends = tickers.some(ticker => !this.dividendMap.has(ticker))
        if (hasMissingDividends) {
            const todayStr = todayISO(this.currentDate)
            const toDateStr = todayISO(new Date(this.currentDate.getTime() + 90 * 86_400_000))
            void this.fetchDividendCalendar(todayStr, toDateStr).then((events) => {
                let updated = false
                for (const event of events) {
                    if (!tickers.includes(event.symbol)) continue
                    const existing = this.dividendMap.get(event.symbol)
                    if (!existing || event.date < existing.date) {
                        this.dividendMap.set(event.symbol, event)
                        updated = true
                    }
                }
                // Pre-fill missing ones with a dummy to prevent endless fetching
                for (const ticker of tickers) {
                    if (!this.dividendMap.has(ticker)) {
                        this.dividendMap.set(ticker, { symbol: ticker, date: '9999-12-31' })
                    }
                }
                if (updated && this.currentView === 'watchlist') {
                    this.watchlistGridApi?.refreshCells({ columns: ['dividends'], force: true })
                }
            }).catch(() => {})
        }
    }
}
