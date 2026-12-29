// An idea as a link, and back. It sits behind the # of the address, which browsers do not send to
// the web server. Whatever comes out of a link was written by a stranger.

import { z } from 'zod'
import { HOSTED_APP_URL } from '@core/config'
import { ITEM_VERSION, LIMITS, type SharedIdea } from './shared-item'
import { cleanLine, cleanText } from './text'

/** Longer than any idea the app makes. */
const MAX_ENCODED = 4000

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/
/** A journal file can hold tickers that the form for adding one refuses. A link with such a ticker could not be opened. */
export const fitsLink = (ticker: string): boolean => TICKER.test(ticker)

const IdeaLinkSchema = z.object({
    v: z.literal(ITEM_VERSION),
    ticker: z.string().regex(TICKER),
    view: z.enum(['bullish', 'neutral', 'bearish']),
    setup: z.string().max(LIMITS.setup).optional(),
    price: z.number().positive().max(1e7).optional(),
    direction: z.enum(['up', 'down']).optional(),
    thesis: z.string().max(LIMITS.thesis).optional()
}).strict().refine(({ price, direction }) => (price === undefined) === (direction === undefined))

const NewerSchema = z.object({ v: z.number().int().gt(ITEM_VERSION) })

export type ReadIdea = { ok: true; idea: SharedIdea } | { ok: false; reason: 'invalid' | 'newer' }

export function encodeIdea({ version, ticker, view, setup, target, thesis }: SharedIdea): string {
    // JSON leaves out what is undefined.
    const bytes = new TextEncoder().encode(JSON.stringify({ v: version, ticker, view, setup, price: target?.price, direction: target?.direction, thesis }))
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const ideaLink = (idea: SharedIdea): string => `${HOSTED_APP_URL}#/idea?d=${encodeIdea(idea)}`

function decode(encoded: string): unknown {
    if (encoded.length > MAX_ENCODED) return null
    try {
        const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
        const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
        return null
    }
}

export function readIdea(encoded: string): ReadIdea {
    const data = decode(encoded)
    const parsed = IdeaLinkSchema.safeParse(data)
    if (!parsed.success) return { ok: false, reason: NewerSchema.safeParse(data).success ? 'newer' : 'invalid' }
    const { ticker, view, price, direction } = parsed.data
    const setup = cleanLine(parsed.data.setup, LIMITS.setup), thesis = cleanText(parsed.data.thesis, LIMITS.thesis)
    return {
        ok: true,
        idea: {
            kind: 'idea', version: ITEM_VERSION, ticker, view,
            ...(setup ? { setup } : {}),
            ...(price !== undefined && direction ? { target: { price, direction } } : {}),
            ...(thesis ? { thesis } : {})
        }
    }
}
