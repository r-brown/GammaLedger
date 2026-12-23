// The strategy name of an imported trade follows from its contracts, not from how many fills it took to open them.
import { expect, it } from 'vitest'
import { createContext } from './helpers/context'
import { leg, shares } from './helpers/legs'

const JAN = '2027-01-15'
const FEB = '2027-02-19'
const LATER = '2026-12-08'

it.each([
    ['Cash-Secured Put', 'the same put sold on two days', [leg('STO', 'PUT', 50, 2), leg('STO', 'PUT', 50, 3, 2, FEB, LATER)]],
    ['Short Call', 'the same call sold on two days', [leg('STO', 'CALL', 50, 2), leg('STO', 'CALL', 50, 3, 1, FEB, LATER)]],
    ['Long Put', 'the same put bought on three days', [leg('BTO', 'PUT', 50, 2), leg('BTO', 'PUT', 50, 3, 1, FEB, LATER), leg('BTO', 'PUT', 50, 3, 1, FEB, '2026-12-09')]],
    ['Stock Purchase', 'shares bought on two days', [shares('BTO', 50, 100), shares('BTO', 51, 100, LATER)]],
    ['Bull Put Spread', 'the higher put sold', [leg('STO', 'PUT', 50, 3), leg('BTO', 'PUT', 45, 1)]],
    ['Bull Put Spread', 'the sold put filled on two days', [leg('STO', 'PUT', 50, 3), leg('STO', 'PUT', 50, 3, 1, FEB, LATER), leg('BTO', 'PUT', 45, 1, 2)]],
    ['Bear Put Spread', 'the lower put sold', [leg('STO', 'PUT', 45, 1), leg('BTO', 'PUT', 50, 3)]],
    ['Bear Call Spread', 'the lower call sold', [leg('STO', 'CALL', 50, 3), leg('BTO', 'CALL', 55, 1)]],
    ['Bull Call Spread', 'the higher call sold', [leg('BTO', 'CALL', 50, 3), leg('STO', 'CALL', 55, 1)]],
    ['Calendar Put Spread', 'one strike, two expirations', [leg('STO', 'PUT', 50, 2, 1, JAN), leg('BTO', 'PUT', 50, 3, 1, FEB)]],
    ['Diagonal Call Spread', 'two strikes, two expirations', [leg('STO', 'CALL', 55, 1, 1, JAN), leg('BTO', 'CALL', 50, 4, 1, FEB)]],
    ['Imported Multi-Leg', 'two different puts sold: nothing is bought, so no spread', [leg('STO', 'PUT', 50, 2), leg('STO', 'PUT', 45, 1)]]
])('%s: %s', (name, _description, legs) => {
    expect(createContext().inferStrategyFromLegs(legs)).toBe(name)
})
