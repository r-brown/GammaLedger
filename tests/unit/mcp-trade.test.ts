import { describe, expect, it } from 'vitest'
import { buildMCPTrade } from '../../src/integrations/mcp'
import type { EnrichedTrade } from '@types-gl/trade'

const trade = (fields: Partial<EnrichedTrade>) => ({ id: 't1', ticker: 'KO', ...fields }) as EnrichedTrade

describe('trades sent to MCP clients', () => {
    it('leaves wheel coverage out when the trade is not a wheel', () => {
        expect(buildMCPTrade(trade({ wheelCoverage: 'n/a' }))).toEqual({ id: 't1', ticker: 'KO' })
    })

    it('sends wheel coverage when the trade is a wheel', () => {
        expect(buildMCPTrade(trade({ wheelCoverage: 'partial' }))).toMatchObject({ wheelCoverage: 'partial' })
    })
})
