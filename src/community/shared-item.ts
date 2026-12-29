// What a member shares: plain data, already reduced to the fields they chose. Text, image and link
// are made from this alone, so a field that is not here cannot appear in them.

export const ITEM_VERSION = 1

export const LIMITS = { ticker: 12, strategy: 60, comment: 500, question: 300, thesis: 400, setup: 80 } as const

export type IdeaView = 'bullish' | 'neutral' | 'bearish'

export interface SharedLeg {
    action: 'Sold' | 'Bought' | 'Bought back' | 'Assigned' | 'Called away' | 'Expired'
    type: 'put' | 'call' | 'shares' | 'cash settlement'
    strike?: number
    expiration?: string
    /** Per share. */
    price?: number
    /** Contracts, or shares for a share trade. */
    quantity?: number
}

/** What happened on one day. */
export interface SharedStep {
    what: 'Opened' | 'Closed' | 'Rolled' | 'Opened and closed' | 'Assigned' | 'Called away' | 'Expired'
    date?: string
    legs: SharedLeg[]
}

interface TradeParts {
    version: typeof ITEM_VERSION
    ticker?: string
    strategy?: string
    /** "Assigned" holds nothing here, for example because the shares are in another trade. */
    state: 'Open' | 'Closed' | 'Expired' | 'Assigned'
    steps: SharedStep[]
    daysHeld?: number
    /** In percent, on the most capital the trade had at risk. Finished trades only. */
    returnPct?: number
    /** The loss had no limit, so there is no return on risk. */
    unlimitedRisk?: true
    /** In dollars, dividends included. `soFar` while the trade is not finished. */
    profit?: { amount: number; soFar: boolean; dividends?: number }
    /** The shown result includes dividends. */
    withDividends?: true
    fees?: number
}

export interface SharedTrade extends TradeParts { kind: 'trade'; comment?: string }
export interface SharedQuestion extends TradeParts { kind: 'question'; question: string }

export interface SharedIdea {
    kind: 'idea'
    version: typeof ITEM_VERSION
    ticker: string
    view: IdeaView
    setup?: string
    target?: { price: number; direction: 'up' | 'down' }
    /** Always there when shared; a received link may have had no room for it. */
    thesis?: string
}

export type SharedItem = SharedTrade | SharedQuestion | SharedIdea
