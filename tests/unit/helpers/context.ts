// The calculation functions wired together exactly as class GammaLedger wires them:
// which module serves which method is read from src/index.ts, so a test cannot pass
// against a different copy of a function than the app runs.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as legsModule from '../../../src/trades/legs'
import * as legSummaryModule from '../../../src/trades/leg-summary'
import * as lifecycleModule from '../../../src/trades/lifecycle'
import * as enrichModule from '../../../src/trades/enrich'
import * as positionsModule from '../../../src/trades/positions'
import * as wheelModule from '../../../src/trades/wheel'
import * as pmccModule from '../../../src/trades/pmcc'
import * as riskModule from '../../../src/trades/risk'
import * as spreadsModule from '../../../src/trades/spreads'
import * as legFormModule from '../../../src/trades/leg-form'
import * as pnlModule from '../../../src/calculations/pnl'
import * as legRealizationModule from '../../../src/calculations/leg-realization'
import * as statsModule from '../../../src/calculations/stats'
import * as assignmentStatsModule from '../../../src/calculations/assignment-stats'
import * as shareCardModule from '../../../src/ui/share-card'
import * as profitRangesModule from '../../../src/ui/profit-ranges'
import * as creditPlaybookDataModule from '../../../src/ui/credit-playbook/data'
import * as creditPlaybookEntriesModule from '../../../src/ui/credit-playbook/entries'
import * as creditPlaybookMetricsModule from '../../../src/ui/credit-playbook/metrics'
import * as creditPlaybookModule from '../../../src/ui/credit-playbook/index'
import * as mcpModule from '../../../src/integrations/mcp'
import * as importOfxModule from '../../../src/imports/ofx'
import * as ofxOrdersModule from '../../../src/imports/ofx-orders'
import * as csvOrdersModule from '../../../src/imports/csv-orders'
import * as importRobinhoodModule from '../../../src/imports/robinhood'
import * as importSchwabModule from '../../../src/imports/schwab'
import * as importPositionKeysModule from '../../../src/imports/position-keys'
import * as importMergeModule from '../../../src/imports/merge'
import * as importControlsModule from '../../../src/imports/controls'
import * as importLogModule from '../../../src/imports/log'
import * as csvMapperModule from '../../../src/imports/csv-mapper'
import * as persistModule from '../../../src/database/persist'
import * as otherTabsModule from '../../../src/database/other-tabs'
import { parseCsvRow } from '../../../src/utils/import-csv'
import * as dates from '../../../src/utils/dates'
import * as dom from '../../../src/utils/dom'
import * as fmt from '../../../src/utils/formatting'

type Fn = (...args: unknown[]) => unknown
const modules: Record<string, Record<string, unknown>> = {
    legsModule, legSummaryModule, lifecycleModule, enrichModule, positionsModule, wheelModule, pmccModule, riskModule, spreadsModule,
    legFormModule, pnlModule, legRealizationModule, statsModule, assignmentStatsModule, dates, dom, fmt,
    shareCardModule, profitRangesModule, mcpModule,
    creditPlaybookDataModule, creditPlaybookEntriesModule, creditPlaybookMetricsModule, creditPlaybookModule,
    importOfxModule, ofxOrdersModule, importRobinhoodModule, csvOrdersModule, importSchwabModule, importPositionKeysModule, importMergeModule,
    importControlsModule, importLogModule, csvMapperModule, persistModule, otherTabsModule
}

const source = readFileSync(fileURLToPath(import.meta.resolve('../../../src/index.ts')), 'utf8')
const wiring = [...source.matchAll(/^ {4}(?:async )?(\w+)\(.*\{ return (\w+)\.(\w+)(\.call)?\(/gm)]
    .filter(([, , moduleName]) => moduleName in modules)
    .map(([, method, moduleName, name, bound]) => ({ method, moduleName, name, bound: Boolean(bound) }))

export interface ContextOptions {
    now?: string
    /** Share price per ticker. */
    quotes?: Record<string, number>
    /** Current market value of a trade's open options, per trade id (short negative). */
    optionValues?: Record<string, number>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TestContext = Record<string, any>

export function createContext({ now = '2026-12-22T18:00:00Z', quotes = {}, optionValues = {} }: ContextOptions = {}): TestContext {
    const context: TestContext = {
        currentDate: new Date(now),
        _wheelPriceFallbackWarned: true,
        trades: [],
        parseCsvRow,
        schwab: {
            quoteCache: new Map(),
            tradeQuoteCache: new Map(Object.entries(optionValues).map(([id, marketValue]) => [id, { marketValue }]))
        },
        getSchwabTradeQuoteKey: (trade: { id: unknown }) => String(trade.id),
        getCachedQuote: (ticker: string) => (ticker in quotes ? { value: { price: quotes[ticker] } } : null)
    }
    for (const { method, moduleName, name, bound } of wiring) {
        const fn = modules[moduleName][name] as Fn
        context[method] = bound ? (...args: unknown[]) => fn.apply(context, args) : fn
    }
    context.stats = (trades: Record<string, unknown>[]) => {
        context.trades = trades.map(trade => context.enrichTradeData(trade))
        return context.calculateAdvancedStats()
    }
    return context
}
