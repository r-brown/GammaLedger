// src/calculations/pnl.ts — Wave 3: P&L calculation helpers.
// Uses the .call(this, …) delegation pattern.

import { reused, type ReuseContext } from '@calculations/reuse'
import type { DollarAmount } from '@types-gl/common'
import type { EnrichedTrade } from '@types-gl/trade'
import type { NormalizedLeg } from '@types-gl/leg'
import type { LegSummary } from '@types-gl/leg-summary'
import type { LegRealizationSummary } from './leg-realization.js'
import { dividendTotalOf } from '@trades/dividends'
import { calendarDaysHeld, calendarDaysUntil } from '../utils/dates.js'

/**
 * Minimum GammaLedger context surface required by P&L calculations.
 * GammaLedger fulfils this interface at runtime via .call(this, …).
 * TODO Phase 3: replace with typed GammaLedger reference once src/index.ts is converted.
 */
interface PnlContext extends ReuseContext {
    summarizeLegs(legs: NormalizedLeg[]): LegSummary
    computeMaxRiskUsingFormula(trade: EnrichedTrade, summary: LegSummary): number
    calculateMaxRisk(trade: EnrichedTrade | null | undefined): DollarAmount
    getCapitalAtRisk(trade: EnrichedTrade | null | undefined): number
    getPeakCapitalAtRisk(trade: EnrichedTrade): number
    calculatePL(trade: EnrichedTrade | null | undefined): DollarAmount
    calculateROI(trade: EnrichedTrade): number | null
    calculateDaysHeld(trade: EnrichedTrade | null | undefined): number
    isClosedStatus(status: string | null | undefined): boolean
    summarizeLegRealization(trade: EnrichedTrade | null | undefined): LegRealizationSummary
    parseDateValue(value: unknown): Date | null
    isPmccTrade(trade: EnrichedTrade): boolean
    readonly currentDate: Date
}

/** P&L of the whole trade: the cash of its legs and its dividends. */
export function calculatePL(this: PnlContext, trade: EnrichedTrade | null | undefined): DollarAmount {
    if (!trade) {
        return 0;
    }

    const summary = this.summarizeLegs(trade.legs || []);
    const cashFlowValue = Number.isFinite(Number(trade.cashFlow)) ? Number(trade.cashFlow) : Number(summary.cashFlow);
    if (!Number.isFinite(cashFlowValue)) {
        return 0;
    }

    return parseFloat((cashFlowValue + dividendTotalOf(trade)).toFixed(2));
}

/**
 * Realized P&L to date: trade.pl for a finished trade, otherwise everything its closed,
 * assigned and expired contracts, its sold shares and its dividends have realized (see
 * leg-realization.ts).
 * Open contracts and shares still held contribute nothing.
 *
 * This is the value behind the realized total, win rate and the monthly P&L chart.
 */
export function calculateRealizedPL(
    this: PnlContext,
    trade: EnrichedTrade | null | undefined
): DollarAmount {
    if (!trade) return 0;

    if (this.isClosedStatus(trade.status)) {
        const pl = Number(trade.pl);
        return Number.isFinite(pl) ? pl : 0;
    }

    return this.summarizeLegRealization(trade).realizedTotal;
}

/**
 * ROI of held shares against their effective cost basis. Null when the basis is not
 * positive — e.g. a wheel whose premiums already exceed the stock cost — where dividing would
 * flip the sign (a +$2,467 position read as -1,502%).
 */
export function calculateBasisROI(unrealizedPL: number, effectiveCostBasis: number): number | null {
    if (!Number.isFinite(unrealizedPL) || !Number.isFinite(effectiveCostBasis) || !(effectiveCostBasis > 0)) {
        return null;
    }
    return parseFloat(((unrealizedPL / effectiveCostBasis) * 100).toFixed(2));
}

/**
 * Return on investment as a percentage (e.g. 15.5 = 15.5%): the P&L of the whole trade on the
 * most it had at risk. What is left at risk would be too small once part of it is closed.
 * Null when there is nothing to divide by: no risk is known, or the loss has no limit.
 */
export function calculateROI(this: PnlContext, trade: EnrichedTrade): number | null {
    const pl = this.calculatePL(trade);
    const capital = this.getPeakCapitalAtRisk(trade);

    if (!(capital > 0) || !Number.isFinite(capital)) {
        return null;
    }

    return parseFloat(((pl / capital) * 100).toFixed(2));
}

/**
 * Maximum capital at risk in dollars, Infinity when the loss has no limit: the amount set by the
 * user, else the one computed from the legs, else a stored one.
 */
export function calculateMaxRisk(this: PnlContext, trade: EnrichedTrade | null | undefined): DollarAmount {
    if (!trade) return 0;
    const override = Number(trade.maxRiskOverride);
    if (Number.isFinite(override) && override > 0) return override;
    const computed = reused(this, 'maxRisk', trade, () => this.computeMaxRiskUsingFormula(trade, this.summarizeLegs(trade.legs || [])));
    return [computed, Number(trade.capitalAtRisk), Number(trade.maxRisk)].find(amount => amount > 0) ?? 0;
}

export function getCapitalAtRisk(this: PnlContext, trade: EnrichedTrade | null | undefined): DollarAmount {
    return this.calculateMaxRisk(trade);
}

/** ROI of a finished trade scaled to a period: ROI × period ÷ days held, without compounding. Null when the ROI is. */
function periodROI(context: PnlContext, trade: EnrichedTrade | null | undefined, period: number): number | null {
    if (!trade || !context.isClosedStatus(trade.status)) return 0;
    const roi = Number.isFinite(trade.roi) ? trade.roi : context.calculateROI(trade);
    if (roi === null) return null;
    const daysHeld = Math.max(1, Number(trade.daysHeld) || context.calculateDaysHeld(trade));
    return parseFloat(((period * roi) / daysHeld).toFixed(2));
}

/**
 * Annualized ROI in percent. Simple scaling is the options-industry convention for return on
 * collateral; compounding would turn a 2% one-day trade into ~137,000% a year. Disclosed in the
 * UI tooltips.
 */
export function calculateAnnualizedROI(this: PnlContext, trade: EnrichedTrade | null | undefined): number | null {
    return periodROI(this, trade, 365);
}

export function calculateWeeklyROI(this: PnlContext, trade: EnrichedTrade | null | undefined): number | null {
    return periodROI(this, trade, 7);
}

export function calculateMonthlyROI(this: PnlContext, trade: EnrichedTrade | null | undefined): number | null {
    return periodROI(this, trade, 30);
}

/** Days to expiration from today, 0 once expired or closed. Null without an expiration, as for shares. */
export function calculateDTE(
    this: PnlContext,
    expirationDate: string | null | undefined,
    trade: EnrichedTrade
): number | null {
    let expDate = this.parseDateValue(expirationDate);

    if (!expDate && this.isPmccTrade(trade)) {
        const pmccExpiration = this.parseDateValue(trade?.pmccShortExpiration);
        if (pmccExpiration) {
            expDate = pmccExpiration;
        }
    }

    if (!expDate) {
        return null;
    }
    if (this.isClosedStatus(trade.status)) {
        return 0;
    }

    // Calendar days, not rounded-up hours: a UTC-midnight expiry read 0 DTE from 8 PM ET the
    // evening before, and still 1 DTE after midnight on expiration day in Europe.
    const days = calendarDaysUntil(expDate, this.currentDate);
    return days === null ? null : Math.max(0, days);
}

/** Calendar days from the opening to the close of a finished trade, or to today. */
export function calculateDaysHeld(this: PnlContext, trade: EnrichedTrade | null | undefined): number {
    if (!trade) {
        return 0;
    }
    return calendarDaysHeld(trade.openedDate, this.isClosedStatus(trade.status) ? trade.closedDate : null, this.currentDate);
}
