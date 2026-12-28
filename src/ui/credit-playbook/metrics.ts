// The figures above the Credit Playbook table.

import type { LegPair } from '@types-gl/credit-playbook'

interface PlaybookMetricsContext {
  formatNumber(value: unknown, opts: Record<string, unknown>): string | null
  formatCurrency(value: unknown, opts?: Record<string, unknown>): string
}

interface PlaybookMetric {
  /** Four figures are always shown, the others behind "More figures". */
  group: 'main' | 'more'
  label: string
  value: string
  sublabel: string
  valueClass: string | undefined
}

const FEATURED = 'All-in marked P&L'

export function renderCreditPlaybookMetrics(this: PlaybookMetricsContext, legPairs: LegPair[] = []): void {
    const container = document.getElementById('credit-playbook-metrics');
    if (!container) {
        return;
    }

    const totalCount = legPairs.length;
    const activePairs = legPairs.filter((pair) => pair.isOpen || pair.isAssigned);
    const closedPairs = legPairs.filter((pair) => !pair.isOpen && !pair.isAssigned);
    const openCount = activePairs.length;
    const closedCount = closedPairs.length;

    const totalPremium = legPairs.reduce((sum, pair) => sum + (Number(pair.premium) || 0), 0);
    // Every row of a trade carries the risk of the whole trade: count it once.
    const risks = [...new Map(activePairs.map(pair => [pair.tradeId, pair.capital])).values()];
    const totalCapital = risks.reduce<number>((sum, risk) => sum + (Number(risk) || 0), 0);
    const unlimitedCount = risks.filter(risk => risk === null).length;
    const unpricedCount = new Set(legPairs.filter(pair => pair.isUnpriced).map(pair => pair.tradeId)).size;

    const realizedOptionPL = legPairs.reduce((sum, pair) => {
        const optionPL = Number(pair.realizedOptionPL);
        return Number.isFinite(optionPL) ? sum + optionPL : sum;
    }, 0);
    const realizedOptionGroupCount = legPairs.filter((pair) => !pair.isCreditAggregate && pair.hasRealizedOptionActivity).length;
    const aggregateRealizedTradeCount = legPairs.filter((pair) => pair.isCreditAggregate && pair.hasRealizedOptionActivity).length;
    const hasRealizedOptions = realizedOptionGroupCount > 0 || aggregateRealizedTradeCount > 0;
    const realizedStockPL = legPairs.reduce((sum, pair) => {
        const stockPL = Number(pair.realizedStockPL);
        return Number.isFinite(stockPL) ? sum + stockPL : sum;
    }, 0);
    const unrealizedStockPL = legPairs.reduce((sum, pair) => {
        const stockPL = Number(pair.unrealizedStockPL);
        return Number.isFinite(stockPL) ? sum + stockPL : sum;
    }, 0);
    const unrealizedOptionPL = legPairs.reduce((sum, pair) => {
        const optionPL = Number(pair.unrealizedOptionPL);
        return Number.isFinite(optionPL) ? sum + optionPL : sum;
    }, 0);
    const markedOptionCount = legPairs.filter(pair => Number.isFinite(Number(pair.unrealizedOptionPL))).length;
    const dividendPL = legPairs.reduce((sum, pair) => sum + (pair.dividendPL ?? 0), 0);
    const allInMarkedPL = realizedOptionPL + unrealizedOptionPL + realizedStockPL + unrealizedStockPL + dividendPL;

    const hasKnownResult = hasRealizedOptions || markedOptionCount > 0 || realizedStockPL !== 0 || unrealizedStockPL !== 0 || dividendPL !== 0;
    const unpricedLabel = `${unpricedCount} open position${unpricedCount === 1 ? '' : 's'}`;

    const winners = closedPairs.filter((p) => (Number(p.allInPL ?? p.pl) || 0) > 0).length;
    const winRate = closedCount > 0 ? (winners / closedCount) * 100 : null;

    const openDTEs = activePairs.map((p) => Number(p.dte)).filter(Number.isFinite);
    const avgDTE = openDTEs.length > 0
        ? Math.round(openDTEs.reduce((s, d) => s + d, 0) / openDTEs.length)
        : null;

    const metrics: PlaybookMetric[] = [
        {
            group: 'more',
            label: 'Positions',
            value: this.formatNumber(totalCount, { decimals: 0, useGrouping: true }) ?? String(totalCount),
            sublabel: `${openCount} active · ${closedCount} closed`,
            valueClass: undefined
        },
        {
            group: 'main',
            label: 'Net Premium',
            value: this.formatCurrency(totalPremium),
            sublabel: 'Total credit/debit across all legs',
            valueClass: totalPremium >= 0 ? 'pl-positive' : 'pl-negative'
        },
        {
            group: 'main',
            label: 'All-in marked P&L',
            value: unpricedCount > 0 && !hasKnownResult ? '—' : this.formatCurrency(allInMarkedPL),
            sublabel: unpricedCount === 0
                ? `Realized + unrealized options + stock P&L${dividendPL ? ' + dividends' : ''}`
                : hasKnownResult
                    ? `Without ${unpricedLabel} that ${unpricedCount === 1 ? 'has' : 'have'} no price`
                    : `${unpricedLabel} ${unpricedCount === 1 ? 'has' : 'have'} no price`,
            valueClass: allInMarkedPL > 0 ? 'pl-positive' : (allInMarkedPL < 0 ? 'pl-negative' : undefined)
        },
        {
            group: 'more',
            label: 'Unrealized option P&L',
            value: markedOptionCount > 0 ? this.formatCurrency(unrealizedOptionPL) : '—',
            sublabel: markedOptionCount > 0
                ? `Current Schwab marks across ${markedOptionCount} position${markedOptionCount === 1 ? '' : 's'}`
                : 'Refresh Schwab prices to mark open options',
            valueClass: unrealizedOptionPL > 0 ? 'pl-positive' : (unrealizedOptionPL < 0 ? 'pl-negative' : undefined)
        },
        {
            group: 'more',
            label: 'Realized option P&L',
            value: hasRealizedOptions ? this.formatCurrency(realizedOptionPL) : '—',
            sublabel: aggregateRealizedTradeCount > 0
                ? 'Across ' + aggregateRealizedTradeCount + ' parent trade' + (aggregateRealizedTradeCount === 1 ? '' : 's') + ' with terminated options'
                : realizedOptionGroupCount > 0
                    ? 'From ' + realizedOptionGroupCount + ' terminated option group' + (realizedOptionGroupCount === 1 ? '' : 's')
                    : 'No terminated option groups',
            valueClass: realizedOptionPL > 0 ? 'pl-positive' : (realizedOptionPL < 0 ? 'pl-negative' : undefined)
        },
        {
            group: 'more',
            label: 'Realized stock P&L',
            value: this.formatCurrency(realizedStockPL),
            sublabel: realizedStockPL !== 0 ? 'Sold or closed assigned shares' : 'No sold stock',
            valueClass: realizedStockPL > 0 ? 'pl-positive' : (realizedStockPL < 0 ? 'pl-negative' : undefined)
        },
        {
            group: 'more',
            label: 'Unrealized stock P&L',
            value: this.formatCurrency(unrealizedStockPL),
            sublabel: unrealizedStockPL !== 0 ? 'Held assigned shares; not sold' : 'No held stock mark',
            valueClass: unrealizedStockPL > 0 ? 'pl-positive' : (unrealizedStockPL < 0 ? 'pl-negative' : undefined)
        },
        ...(dividendPL ? [{
            group: 'more' as const,
            label: 'Dividends',
            value: this.formatCurrency(dividendPL),
            sublabel: 'Paid on the shares of these positions',
            valueClass: dividendPL > 0 ? 'pl-positive' : 'pl-negative'
        }] : []),
        {
            group: 'main',
            label: 'Win Rate',
            value: Number.isFinite(winRate)
                ? `${(this.formatNumber(winRate as number, { decimals: 1, useGrouping: false }) ?? (winRate as number).toFixed(1))}%`
                : '—',
            sublabel: closedCount > 0 ? `${winners}W / ${closedCount - winners}L` : 'No closed positions',
            valueClass: undefined
        },
        {
            group: 'main',
            label: 'Active Risk',
            value: this.formatCurrency(totalCapital),
            sublabel: openCount > 0
                ? `${openCount} open position${openCount === 1 ? '' : 's'}${unlimitedCount > 0 ? `, ${unlimitedCount} without a risk limit not counted` : ''}`
                : 'No open positions',
            valueClass: undefined
        },
        {
            group: 'more',
            label: 'Avg DTE',
            value: Number.isFinite(avgDTE) ? String(avgDTE) : '—',
            sublabel: openDTEs.length > 0 ? `${openDTEs.length} open with expiration` : 'No active expirations',
            valueClass: undefined
        }
    ];

    const isMoreOpen = container.querySelector('details')?.open ?? false;
    const gridOf = (group: string): HTMLElement => {
        const grid = document.createElement('div');
        grid.className = 'credit-playbook-metric-grid';
        // The result comes first, then the figures in the order above.
        const cards = metrics.filter(metric => metric.group === group)
            .sort((a, b) => Number(b.label === FEATURED) - Number(a.label === FEATURED));
        grid.append(...cards.map(buildCard));
        return grid;
    };

    const more = document.createElement('details');
    more.className = 'credit-playbook-more';
    more.open = isMoreOpen;
    const summary = document.createElement('summary');
    summary.textContent = 'More figures';
    more.append(summary, gridOf('more'));
    container.replaceChildren(gridOf('main'), more);
}

function buildCard(metric: PlaybookMetric): HTMLElement {
    const card = document.createElement('div');
    card.className = metric.label === FEATURED ? 'card credit-playbook-metric--featured' : 'card';
    const body = document.createElement('div');
    body.className = 'card__body';
    const value = document.createElement('div');
    value.className = `card-value ${metric.valueClass ?? ''}`.trim();
    value.textContent = metric.value;
    const label = document.createElement('small');
    label.className = 'card-subtitle';
    label.textContent = metric.label;
    const sublabel = document.createElement('span');
    sublabel.className = 'credit-playbook-detail-meta';
    sublabel.textContent = metric.sublabel;
    body.append(value, label, sublabel);
    card.append(body);
    return card;
}
