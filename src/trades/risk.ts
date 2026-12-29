// src/trades/risk.ts — Wave 3: Risk formula context, max-risk computation, and tooltip helpers.
// Uses the .call(this, …) delegation pattern.

import type { RiskValue } from '../types/common'
import type { NormalizedLeg } from '../types/leg'
import { computeEntryRisk, computeOpenRisk, computePeakRisk, openPosition, type PeakRiskLeg } from '@calculations/peak-risk'
import { worstPayoff, type PayoffPosition } from '@calculations/payoff'
import { matchAssignments, matchCalledAwayCalls } from './assignment'
import { dividendTotalOf } from './dividends'
import { roundShares, sharesText } from './wheel'

// ---------------------------------------------------------------------------
// M3 helpers — RiskValue tagged union conversions
// ---------------------------------------------------------------------------

/** Singleton for the "unlimited risk" variant. Safe to re-use. */
export const UNLIMITED_RISK: RiskValue = { kind: 'unlimited' }

/** Construct a finite RiskValue from a dollar amount. */
export function finiteRisk(amount: number): RiskValue {
    return { kind: 'finite', amount }
}

/**
 * Convert a raw `maxRisk` number (which may be Infinity) to a RiskValue.
 * Use this to populate `enriched.riskValue` in enrichTradeData.
 */
export function toRiskValue(maxRisk: number): RiskValue {
    return maxRisk === Number.POSITIVE_INFINITY ? UNLIMITED_RISK : finiteRisk(maxRisk)
}

/**
 * Type guard — narrows RiskValue to the finite variant.
 *
 * ```ts
 * if (isFiniteRisk(trade.riskValue)) {
 *   const dollars: number = trade.riskValue.amount
 * }
 * ```
 */
export function isFiniteRisk(v: RiskValue): v is { kind: 'finite'; amount: number } {
    return v.kind === 'finite'
}

const hasStrike = (leg: Record<string, unknown>): boolean => Number(leg.strike) > 0

interface RiskContext {
    summarizeLegs(legs: unknown[]): Record<string, unknown>
    getLegSide(leg: Record<string, unknown>): string
    getLegAction(leg: Record<string, unknown>): string
    getLegMultiplier(leg: Record<string, unknown>): number
    calculateLegCashFlow(leg: Record<string, unknown>): number
    buildLegLifecycleKey(leg: Record<string, unknown>): string
    readonly currentDate: Date
    getCapitalAtRisk(trade: Record<string, unknown> | null | undefined): number
    computeMaxRiskUsingFormula(trade: Record<string, unknown>, summary: Record<string, unknown> | null): number
    buildFormulaTooltipContent(trade: Record<string, unknown>, metricType: string): string | null
    buildMaxRiskTooltip(strategyName: string, trade: Record<string, unknown>, details: Record<string, unknown>): string
    buildPLTooltip(trade: Record<string, unknown>, details: Record<string, unknown>): string
    buildPLVariables(trade: Record<string, unknown>, details: Record<string, unknown>): Array<{ displayName: string; value: string }>
    positionFormulaTooltip(wrapper: HTMLElement, tooltip: HTMLElement): void
    getStrategyDisplayName(name: string): string
    formatCurrency(value: number): string
    isClosedStatus(status: unknown): boolean
    escapeHtml(text: string): string
}

/**
 * The legs as the risk calculations read them. A contract ended by assignment gets a closing
 * leg without cash on that day; cash settlements only book a result and carry no risk.
 */
function toRiskLegs(context: RiskContext, details: Record<string, unknown>): PeakRiskLeg[] {
    const legs = (Array.isArray(details?.legs) ? details.legs as NormalizedLeg[] : [])
        .filter(leg => Math.abs(Number(leg.quantity) || 0) > 0 && String(leg.type || '').toUpperCase() !== 'CASH');
    const riskLegs: PeakRiskLeg[] = legs.map(normalized => {
        const leg = normalized as unknown as Record<string, unknown>;
        return {
            type: String(leg.type || ''),
            strike: Number(leg.strike),
            expirationDate: String(leg.expirationDate || ''),
            executionDate: String(leg.executionDate || ''),
            executionTimestamp: String(leg.executionTimestamp || ''),
            quantity: Number(leg.quantity),
            multiplier: context.getLegMultiplier(leg),
            action: context.getLegAction(leg),
            isOpening: context.getLegSide(leg) === 'OPEN',
            cashFlow: context.calculateLegCashFlow(leg)
        };
    });
    if (!legs.some(leg => leg.type === 'STOCK')) return riskLegs;

    const keyOf = (leg: NormalizedLeg) => context.buildLegLifecycleKey(leg as unknown as Record<string, unknown>);
    for (const { contracts, dates } of [matchAssignments(legs, keyOf), matchCalledAwayCalls(legs, keyOf)]) {
        for (const [key, quantity] of contracts) {
            const index = legs.findIndex(leg => keyOf(leg) === key);
            const expiration = riskLegs[index].expirationDate.slice(0, 10);
            const booked = dates.get(key) ?? '';
            riskLegs.push({
                ...riskLegs[index],
                executionDate: booked && expiration && expiration < booked ? expiration : booked || expiration,
                executionTimestamp: '',
                quantity,
                action: 'BUY',
                isOpening: false,
                cashFlow: 0
            });
        }
    }
    return riskLegs;
}

/**
 * Maximum risk of a trade from its legs, whatever its strategy is called: for an open trade
 * the most that what is still open can lose, for a finished one the most it could have lost
 * at any point. 0 when the legs do not say (the caller then uses the stored value).
 */
export function computeMaxRiskUsingFormula(
    this: RiskContext,
    trade: Record<string, unknown> = {},
    summary: Record<string, unknown> | null = null
): number {
    const details = summary || this.summarizeLegs((trade?.legs as unknown[]) || []);
    const legs = toRiskLegs(this, details);
    if (!legs.length) return 0;
    const open = openPosition(legs, this.currentDate);
    if (!open) return 0;
    const risk = open.positions.length
        ? computeOpenRisk(legs, this.currentDate)
        : computePeakRisk(legs, this.currentDate)?.maxLoss ?? computeEntryRisk(legs);
    if (risk === 'unlimited') return Number.POSITIVE_INFINITY;
    return parseFloat((risk ?? 0).toFixed(2));
}

/** What a trade still holds, and the cash all its legs and dividends booked so far. Null when nothing is open or a leg is incomplete. */
export function getOpenPosition(this: RiskContext, trade: Record<string, unknown>): { positions: PayoffPosition[]; bookedCash: number } | null {
    const details = this.summarizeLegs((trade.legs as unknown[]) || []);
    const open = openPosition(toRiskLegs(this, details), this.currentDate);
    if (!open?.positions.length) return null;
    const legs = Array.isArray(details.legs) ? details.legs as Record<string, unknown>[] : [];
    return { positions: open.positions, bookedCash: legs.reduce((sum, leg) => sum + this.calculateLegCashFlow(leg), dividendTotalOf(trade)) };
}

/** The most a trade had at risk at any point so far; the user's own limit comes first. */
export function getPeakCapitalAtRisk(this: RiskContext, trade: Record<string, unknown>): number {
    const capital = this.getCapitalAtRisk(trade);
    if (Number(trade.maxRiskOverride) > 0) return capital;
    const legs = toRiskLegs(this, this.summarizeLegs((trade.legs as unknown[]) || []));
    const peak = computePeakRisk(legs, this.currentDate)?.maxLoss ?? 0;
    return peak === 'unlimited' ? Number.POSITIVE_INFINITY : Math.max(capital, peak);
}

export function assessRisk(
    this: RiskContext,
    trade: Record<string, unknown>,
    summary: Record<string, unknown>
): { maxRiskValue: number; maxRiskLabel: string; unlimited: boolean } {
    const details = summary || this.summarizeLegs((trade?.legs as unknown[]) || []);
    const maxRisk = this.computeMaxRiskUsingFormula(trade, details);
    const result = { maxRiskValue: 0, maxRiskLabel: '$0.00', unlimited: false };
    if (maxRisk === Number.POSITIVE_INFINITY) {
        result.maxRiskValue = Number.POSITIVE_INFINITY;
        result.maxRiskLabel = 'Unlimited';
        result.unlimited = true;
        (details as Record<string, unknown>).capitalAtRisk = Number.POSITIVE_INFINITY;
        return result;
    }
    if (Number.isFinite(maxRisk) && maxRisk > 0) {
        result.maxRiskValue = maxRisk;
        result.maxRiskLabel = this.formatCurrency(maxRisk);
    }
    (details as Record<string, unknown>).capitalAtRisk = result.maxRiskValue;
    return result;
}

/** One line about each strategy, shown in the max risk tooltip. */
const STRATEGY_EXPLANATIONS: Readonly<Record<string, string>> = {
    "Bear Call Ladder": "Limited loss between the strikes; gains if the stock rises far above them.",
    "Bear Call Spread": "Limited risk and limited profit; bearish strategy. (Sell K1, Buy K2)",
    "Bear Put Ladder": "Limited loss, reached if the stock falls to $0; best near the short strikes.",
    "Bear Put Spread": "Defined-risk bearish spread. (Buy K2, Sell K1)",
    "Box Spread": "Arbitrage strategy.",
    "Bull Call Ladder": "Unlimited risk if the stock rises far above the highest strike; best near the short strikes.",
    "Bull Call Spread": "Limited risk, limited reward bullish spread. (Buy K1, Sell K2)",
    "Bull Put Ladder": "Limited loss between the strikes; gains if the stock falls far below them.",
    "Bull Put Spread": "Defined-risk bullish spread. (Sell K2, Buy K1)",
    "Calendar Call Spread": "Limited loss; profit depends on volatility and timing.",
    "Calendar Put Spread": "Neutral to bearish position with limited loss.",
    "Calendar Straddle": "Limited loss; profit from time decay and volatility.",
    "Calendar Strangle": "Limited loss; profit depends on implied volatility.",
    "Call Broken Wing": "Variant of butterfly.",
    "Call Ratio Backspread": "Unlimited upside profit; limited downside loss.",
    "Call Ratio Spread": "Neutral to slightly bearish; unlimited risk, limited gain.",
    "Cash-Secured Put": "Limited profit (premium); risk if assigned and stock drops.",
    "Collar": "Stock-protection strategy with capped loss and gain.",
    "Covered Call": "Income from premium; capped upside.",
    "Covered Put": "Unlimited risk if stock rises.",
    "Covered Short Straddle": "Shares, a short call and a short put. Largest loss if the stock falls to $0.",
    "Covered Short Strangle": "Shares, a short call and a short put. Largest loss if the stock falls to $0.",
    "Diagonal Call Spread": "Limited loss; profit from time and direction.",
    "Diagonal Put Spread": "Limited risk and profit potential.",
    "Double Diagonal": "Limited loss, volatility-driven profit.",
    "Guts": "Buy ITM call (K1) and ITM put (K2). Max loss between strikes.",
    "Inverse Call Broken Wing": "Same as Short Call Butterfly.",
    "Inverse Iron Butterfly": "Same as Long Iron Butterfly.",
    "Inverse Iron Condor": "Same as Long Iron Condor.",
    "Inverse Put Broken Wing": "Same as Short Put Butterfly.",
    "Iron Albatross": "Wide iron condor variant; low reward and risk.",
    "Iron Butterfly": "Limited loss and gain; centered around middle strike.",
    "Iron Condor": "Neutral strategy; max loss at either wing.",
    "Jade Lizard": "No upside risk if net credit. Short Put + Short Call Spread.",
    "Long Call": "Max loss is premium paid.",
    "Long Call Butterfly": "Limited loss and gain.",
    "Long Call Condor": "Limited loss.",
    "Long Put": "Max loss is premium paid; bearish.",
    "Long Put Butterfly": "Limited loss and gain.",
    "Long Put Condor": "Limited loss.",
    "Long Straddle": "Profit from big move in either direction.",
    "Long Strangle": "Profit from big move; lower cost than straddle.",
    "Poor Man's Covered Call": "LEAPS-backed covered call. Risk is usually the net debit paid.",
    "Protective Put": "Stock protection.",
    "Put Broken Wing": "Variant of butterfly.",
    "Put Ratio Backspread": "Large profit if the stock falls; limited loss.",
    "Put Ratio Spread": "Neutral to slightly bearish; large but limited loss, reached if the stock falls to $0.",
    "Reverse Jade Lizard": "Short Call + Short Put Spread. Unlimited risk if the stock rises.",
    "Short Call": "Unlimited risk if stock rises.",
    "Short Call Butterfly": "Limited loss and gain.",
    "Short Call Condor": "Limited loss and profit.",
    "Short Guts": "Unlimited risk, limited reward between strikes.",
    "Short Put": "Income from selling put; risk if stock drops.",
    "Short Put Butterfly": "Limited loss and gain.",
    "Short Put Condor": "Limited loss and profit.",
    "Short Straddle": "Unlimited risk if the stock rises, large risk if it falls.",
    "Short Strangle": "Unlimited risk if the stock rises, large risk if it falls; gain limited to the credit.",
    "Straddle": "Profit from big move in either direction (if bought) or time decay (if sold).",
    "Strangle": "Profit from big move (if bought) or time decay (if sold) with split strikes.",
    "Strap": "Bullish volatility play (Buy 2 Calls, Buy 1 Put).",
    "Strip": "Bearish volatility play (Buy 1 Call, Buy 2 Puts).",
    "Synthetic Long Stock": "Replicates long stock; unlimited gain, loss limited to the stock falling to $0.",
    "Synthetic Put": "Replicates a long put.",
    "Synthetic Short Stock": "Replicates short stock; unlimited risk if the stock rises.",
    "Wheel": "Sell a put, take the shares if assigned, then sell calls against them."
}

export function buildFormulaTooltipContent(
    this: RiskContext,
    trade: Record<string, unknown>,
    metricType: string
): string | null {
    if (!trade || !metricType) return null;
    const details = this.summarizeLegs((trade.legs as unknown[]) || []);
    if (metricType === 'maxRisk') {
        return this.buildMaxRiskTooltip(this.getStrategyDisplayName((trade.strategy as string) || ''), trade, details);
    }
    if (metricType === 'pl') return this.buildPLTooltip(trade, details);
    return null;
}

const signedDollars = (value: number): string => `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`

export function buildMaxRiskTooltip(
    this: RiskContext,
    strategyName: string,
    trade: Record<string, unknown>,
    details: Record<string, unknown>
): string {
    const maxRisk = Number(trade.maxRisk);
    const result = trade.riskIsUnlimited || maxRisk === Number.POSITIVE_INFINITY ? '∞ (Unlimited)' : signedDollars(maxRisk || 0);
    const variables: Array<[string, string]> = [];
    const notes = [STRATEGY_EXPLANATIONS[strategyName]];
    let formula = '';

    const legs = toRiskLegs(this, details);
    const open = legs.length ? openPosition(legs, this.currentDate) : null;
    const peak = open && !open.positions.length ? computePeakRisk(legs, this.currentDate) : null;
    if (Number(trade.maxRiskOverride) > 0) {
        notes.push('Set by you on this trade.');
    } else if (open?.positions.length) {
        const worst = worstPayoff(open.positions);
        formula = '−(net cash received + lowest value at expiration)';
        notes.push('The open position valued at expiration for every stock price from $0 up. Contracts with different expirations are checked at each one, ignoring time value left in the later ones.');
        variables.push(['Net cash received for what is open', signedDollars(open.cash)]);
        variables.push(['Lowest value at expiration', worst === null ? 'no limit as the stock rises' : signedDollars(worst)]);
    } else if (peak) {
        formula = 'highest over all fill dates of −(cash booked so far + lowest value of the open position at expiration)';
        notes.push(peak.adjusted
            ? 'Finished, and adjusted after entry (rolled or added to): the most it could have lost at any point, counting every credit, buyback and fee up to then.'
            : 'Finished: the most it could have lost while it was open.');
    }
    variables.push(['Max Risk (Result)', result]);

    const section = (body: string) => `<div class="formula-tooltip__section">${body}</div>`;
    return [
        `<div class="formula-tooltip__title"><span class="formula-tooltip__strategy">${this.escapeHtml(strategyName)}</span>Max Risk</div>`,
        ...notes.filter(Boolean).map(note => section(`<div class="formula-tooltip__explanation">${this.escapeHtml(note)}</div>`)),
        formula && section(`<div class="formula-tooltip__label">Formula</div><div class="formula-tooltip__formula">${this.escapeHtml(formula)}</div>`),
        section(`<div class="formula-tooltip__label">Calculation</div><div class="formula-tooltip__variables">${variables.map(([name, value]) =>
            `<div class="formula-tooltip__variable"><span class="formula-tooltip__variable-name">${this.escapeHtml(name)}</span><span class="formula-tooltip__variable-value">${this.escapeHtml(value)}</span></div>`
        ).join('')}</div>`)
    ].join('');
}

export function buildPLTooltip(
    this: RiskContext,
    trade: Record<string, unknown>,
    details: Record<string, unknown>
): string {
    const html: string[] = [];
    html.push(`<div class="formula-tooltip__title">P&L Calculation</div>`);
    if (!this.isClosedStatus(trade.status)) {
        html.push(`<div class="formula-tooltip__section"><div class="formula-tooltip__explanation">This position is currently open. P&L shown is unrealized.</div></div>`);
    }
    html.push(`<div class="formula-tooltip__section"><div class="formula-tooltip__label">Formula</div><div class="formula-tooltip__formula">P&L = Total Credits - Total Debits - Fees${dividendTotalOf(trade) ? ' + Dividends' : ''}</div></div>`);
    const plVariables = this.buildPLVariables(trade, details);
    if (plVariables.length > 0) {
        html.push(`<div class="formula-tooltip__section"><div class="formula-tooltip__label">Calculation</div><div class="formula-tooltip__variables">`);
        plVariables.forEach(v => {
            html.push(`<div class="formula-tooltip__variable"><span class="formula-tooltip__variable-name">${this.escapeHtml(v.displayName)}</span><span class="formula-tooltip__variable-value">${this.escapeHtml(v.value)}</span></div>`);
        });
        html.push(`</div></div>`);
    }
    return html.join('');
}

export function buildPLVariables(
    this: RiskContext,
    trade: Record<string, unknown>,
    details: Record<string, unknown>
): Array<{ displayName: string; value: string }> {
    const variables: Array<{ displayName: string; value: string }> = [];
    if (details && Number.isFinite(details.totalCredit as number)) variables.push({ displayName: 'Total Credits', value: `$${(details.totalCredit as number).toFixed(2)}` });
    if (details && Number.isFinite(details.totalDebit as number)) variables.push({ displayName: 'Total Debits', value: `$${(details.totalDebit as number).toFixed(2)}` });
    if (details && Number.isFinite(details.totalFees as number)) variables.push({ displayName: 'Fees', value: `$${(details.totalFees as number).toFixed(2)}` });
    const dividends = dividendTotalOf(trade);
    if (dividends) variables.push({ displayName: 'Dividends', value: signedDollars(dividends) });
    const plValue = Number(trade.pl);
    if (Number.isFinite(plValue)) variables.push({ displayName: 'P&L (Result)', value: `$${plValue.toFixed(2)}` });
    return variables;
}

export function createFormulaIcon(
    this: RiskContext,
    trade: Record<string, unknown>,
    metricType: string
): HTMLElement | null {
    const wrapper = document.createElement('span');
    wrapper.className = 'formula-value-wrapper';
    const icon = document.createElement('button');
    icon.type = 'button';
    icon.className = 'formula-info-icon';
    icon.textContent = 'i';
    icon.setAttribute('aria-label', `View ${metricType === 'maxRisk' ? 'max risk' : 'P&L'} calculation`);
    const tooltip = document.createElement('div');
    tooltip.className = 'formula-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    const content = this.buildFormulaTooltipContent(trade, metricType);
    if (content) {
        tooltip.innerHTML = content;

        // Append to <body> so the tooltip is never clipped by AG Grid's transform
        // stacking context. A unique ID links wrapper → tooltip for external callers.
        const tooltipId = `gl-ft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        tooltip.id = tooltipId;
        wrapper.dataset.tooltipId = tooltipId;
        document.body.appendChild(tooltip);

        // Opens on hover, keyboard focus and tap; stays while the pointer is on
        // it; closes on leave, blur and Escape.
        icon.setAttribute('aria-describedby', tooltipId);
        let hideTimer: ReturnType<typeof setTimeout> | null = null;
        const reposition = () => this.positionFormulaTooltip(wrapper, tooltip);
        const showTooltip = () => {
            if (hideTimer) clearTimeout(hideTimer);
            reposition();
            tooltip.classList.add('is-visible');
            window.addEventListener('scroll', reposition, { passive: true });
        };
        const hideTooltip = () => {
            if (hideTimer) clearTimeout(hideTimer);
            tooltip.classList.remove('is-visible');
            window.removeEventListener('scroll', reposition);
        };
        const leave = () => {
            if (document.activeElement === icon) return;
            hideTimer = setTimeout(hideTooltip, 150);
        };

        wrapper.appendChild(icon);
        wrapper.addEventListener('mouseenter', showTooltip);
        wrapper.addEventListener('mouseleave', leave);
        tooltip.addEventListener('mouseenter', showTooltip);
        tooltip.addEventListener('mouseleave', leave);
        icon.addEventListener('focus', showTooltip);
        icon.addEventListener('blur', hideTooltip);
        icon.addEventListener('click', (event) => {
            event.stopPropagation();
            icon.focus();
            showTooltip();
        });
        icon.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            hideTooltip();
        });

        return wrapper;
    }
    return null;
}

export function positionFormulaTooltip(
    this: RiskContext,
    wrapper: HTMLElement,
    tooltip: HTMLElement
): void {
    if (!wrapper || !tooltip) return;
    const iconRect = wrapper.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    let top = iconRect.top - tooltipRect.height - 12;
    let left = iconRect.left + (iconRect.width / 2) - (tooltipRect.width / 2);
    if (top < 10) top = iconRect.bottom + 12;
    if (left < 10) left = 10;
    else if (left + tooltipRect.width > viewportWidth - 10) left = viewportWidth - tooltipRect.width - 10;
    tooltip.style.top = `${top}px`;
    tooltip.style.left = `${left}px`;
}

export function formatStrikeValue(value: unknown): string {
    const strike = Number(value);
    if (!Number.isFinite(strike)) return '—';
    return Number.isInteger(strike) ? strike.toString() : strike.toFixed(2);
}

export function derivePrimaryStrike(
    this: RiskContext,
    summary: Record<string, unknown>
): number | null {
    if (!summary || !Array.isArray(summary.legs)) return null;
    const activeLegs = Array.isArray(summary?.activeOpenLegs) && (summary.activeOpenLegs as unknown[]).length > 0 && summary.hasClosedOutOpenLegs
        ? (summary.activeOpenLegs as Record<string, unknown>[]) : null;
    const openLegs = activeLegs || (summary.legs as Record<string, unknown>[]).filter(leg => this.getLegSide(leg) === 'OPEN');
    const relevantLegs = openLegs.length ? openLegs : (summary.legs as Record<string, unknown>[]);
    const shortOption = relevantLegs.find(leg => this.getLegAction(leg) === 'SELL' && hasStrike(leg));
    if (shortOption) return Number(shortOption.strike);
    const anyOption = relevantLegs.find(hasStrike);
    return anyOption ? Number(anyOption.strike) : null;
}

export function getActiveStrikeForDisplay(
    this: RiskContext,
    summary: Record<string, unknown>
): number | null {
    if (!summary || !Array.isArray(summary.legs) || (summary.legs as unknown[]).length === 0) return null;
    const legsWithStrike = (summary.legs as Record<string, unknown>[]).filter(hasStrike);
    if (legsWithStrike.length === 0) return null;
    const optionLegs = legsWithStrike.filter((leg) => ['CALL', 'PUT'].includes(((leg.type as string) || '').toUpperCase()));
    const openOptionLegs = optionLegs.filter((leg) => this.getLegSide(leg) === 'OPEN');
    const openLegs = legsWithStrike.filter((leg) => this.getLegSide(leg) === 'OPEN');
    const candidates = openOptionLegs.length ? openOptionLegs : optionLegs.length ? optionLegs : openLegs.length ? openLegs : legsWithStrike;

    let chosenLeg: Record<string, unknown> | null = null, chosenTimestamp = Number.NEGATIVE_INFINITY, chosenPriority = Number.NEGATIVE_INFINITY, chosenIndex = -1;
    candidates.forEach((leg, index) => {
        const executionDate = leg.executionDate ? new Date(leg.executionDate as string) : null;
        const timestamp = executionDate && !Number.isNaN(executionDate.getTime()) ? executionDate.getTime() : Number.NEGATIVE_INFINITY;
        const actionPriority = this.getLegAction(leg) === 'SELL' ? 1 : 0;
        if (timestamp > chosenTimestamp || (timestamp === chosenTimestamp && actionPriority > chosenPriority) ||
            (timestamp === chosenTimestamp && actionPriority === chosenPriority && index > chosenIndex)) {
            chosenLeg = leg; chosenTimestamp = timestamp; chosenPriority = actionPriority; chosenIndex = index;
        }
    });
    return chosenLeg ? Number((chosenLeg as Record<string, unknown>).strike) : null;
}

export function buildStrikeDisplay(
    this: RiskContext,
    trade: Record<string, unknown>,
    summary: Record<string, unknown> | null = null
): string {
    const legSummary = summary || this.summarizeLegs((trade?.legs as unknown[]) || []);
    const legs = (legSummary?.legs as Record<string, unknown>[]) || [];
    if (legs.length === 0) return '—';
    const activeLegs = Array.isArray(legSummary?.activeOpenLegs) && (legSummary.activeOpenLegs as unknown[]).length > 0 && legSummary.hasClosedOutOpenLegs
        ? (legSummary.activeOpenLegs as Record<string, unknown>[]) : null;
    const openLegs = activeLegs || legs.filter(leg => this.getLegSide(leg) === 'OPEN');
    const relevantLegs = openLegs.length ? openLegs : legs;
    const optionLegs = relevantLegs.filter(leg => ['CALL', 'PUT'].includes(leg.type as string) && hasStrike(leg));

    if (optionLegs.length > 0) {
        const grouped = optionLegs.reduce((acc: Record<string, Set<number>>, leg) => {
            const key = leg.type === 'CALL' ? 'C' : 'P';
            if (!acc[key]) acc[key] = new Set();
            acc[key].add(Number(leg.strike));
            return acc;
        }, {});
        const segments = Object.entries(grouped)
            .map(([label, strikes]) => `${label}${Array.from(strikes as Set<number>).sort((a, b) => a - b).map(s => formatStrikeValue(s)).join('/')}`)
            .sort();
        return segments.join(' · ') || '—';
    }

    const stockLegs = relevantLegs.filter(leg => leg.type === 'STOCK');
    if (stockLegs.length > 0) {
        const shares = stockLegs.reduce((sum, leg) => {
            const quantity = (leg.quantity as number) * this.getLegMultiplier(leg);
            return sum + (this.getLegAction(leg) === 'BUY' ? quantity : -quantity);
        }, 0);
        const totalShares = Math.abs(roundShares(shares));
        if (totalShares > 0) return `${sharesText(totalShares)} sh`;
    }
    return '—';
}
