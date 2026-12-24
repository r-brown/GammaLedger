// src/ui/dashboard.ts — Wave 10: Main dashboard update orchestration.
// Uses the .call(this, …) delegation pattern.

import { reusingResults, type ReuseContext } from '@calculations/reuse'
import { updateEmptyJournal } from './dashboard/empty-journal'
import type { Stats } from '@types-gl/stats'
import type { EnrichedTrade } from '@types-gl/trade'

interface DashboardContext extends ReuseContext {
  currentView: string
  trades: EnrichedTrade[]
  latestStats: Stats | null
  assignedPositionsStatusFilter: string
  aiAgent: { updateContext(ctx: Record<string, unknown>): void } | null
  updateActivePositionsTable(trades: EnrichedTrade[]): void
  updateRecentTradesTable(trades: EnrichedTrade[], activeCount: number): void
  updateAssignedPositionsTable(): void
  updateShareCard(stats: Stats): void
  refreshShareCardChart(): void
  syncCumulativePLControls(): void
  updateCreditPlaybookView(): void
  updateAllCharts(): void
  creditPlaybookNeedsRefresh: boolean
  chartsTimer?: ReturnType<typeof setTimeout>
  setAssignedPositionsStatusFilter(status: string): void
  syncAssignedPositionsStatusFilter(): void
  calculateAdvancedStats(): Stats
  renderHeadlineStrip(stats: Stats): void
  renderGroupedMetrics(stats: Stats): void
  renderConcentration(stats: Stats): void
}

export function updateDashboard(this: DashboardContext): void {
    reusingResults(this, () => drawDashboard.call(this))

    // Several updates in a row draw the charts once.
    clearTimeout(this.chartsTimer)
    this.chartsTimer = setTimeout(() => this.updateAllCharts(), 200)
}

function drawDashboard(this: DashboardContext): void {
    const stats = this.calculateAdvancedStats()
    const { openTradesList, closedTradesList } = stats

    this.latestStats = stats
    updateEmptyJournal.call(this)

    if (this.aiAgent) {
        this.aiAgent.updateContext({ stats, openTrades: openTradesList })
    }

    this.renderHeadlineStrip(stats)
    document.querySelector('.dashboard-view')?.classList.remove('is-loading')
    this.renderGroupedMetrics(stats)
    this.renderConcentration(stats)

    this.updateActivePositionsTable(openTradesList)
    this.updateRecentTradesTable(closedTradesList, stats.activePositions)
    this.updateAssignedPositionsTable()
    this.updateShareCard(stats)
    this.refreshShareCardChart()
    this.syncCumulativePLControls()

    this.creditPlaybookNeedsRefresh = true
    if (this.currentView === 'credit-playbook') {
        this.updateCreditPlaybookView()
    }
}

export function initializeAssignedPositionsStatusFilter(this: DashboardContext): void {
    const controls = document.getElementById('assigned-positions-status-filter');
    if (!controls) {
        return;
    }

    if (controls.dataset.initialized === 'true') {
        this.syncAssignedPositionsStatusFilter();
        return;
    }

    controls.addEventListener('click', (event) => {
        const target = event.target instanceof HTMLElement
            ? event.target.closest('button[data-status]')
            : null;
        if (!target) {
            return;
        }

        const { status } = (target as HTMLElement).dataset;
        if (!status) {
            return;
        }

        this.setAssignedPositionsStatusFilter(status);
    });

    controls.dataset.initialized = 'true';
    this.syncAssignedPositionsStatusFilter();
    initializeQuotesOffStrip();
}

function initializeQuotesOffStrip(): void {
    const strip = document.getElementById('quotes-off-strip');
    if (!strip || strip.dataset.bound === 'true') {
        return;
    }
    strip.dataset.bound = 'true';
    document.getElementById('quotes-off-dismiss')?.addEventListener('click', () => {
        strip.dataset.dismissed = 'true';
        strip.hidden = true;
    });
    document.getElementById('quotes-off-settings')?.addEventListener('click', () => {
        document.querySelector<HTMLElement>('[data-view="settings"]')?.click();
    });
}

export function setAssignedPositionsStatusFilter(this: DashboardContext, status: string): void {
    const normalized = status === 'closed' ? 'closed' : 'open';
    if (normalized === this.assignedPositionsStatusFilter) {
        return;
    }

    this.assignedPositionsStatusFilter = normalized;
    this.syncAssignedPositionsStatusFilter();
    this.updateAssignedPositionsTable();
}

export function syncAssignedPositionsStatusFilter(this: DashboardContext): void {
    const controls = document.getElementById('assigned-positions-status-filter');
    if (!controls) {
        return;
    }

    const currentStatus = this.assignedPositionsStatusFilter;
    controls.querySelectorAll('button[data-status]').forEach((button) => {
        const buttonStatus = (button as HTMLElement).dataset.status;
        const isActive = buttonStatus === currentStatus;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
    });
}
