import { expect, test } from 'vitest'
import { computeNetOpenLegs, filterUnexpired, type NetLegInput } from '@calculations/net-open-legs'

const fill = (extra: Partial<NetLegInput>): NetLegInput => ({
    type: 'CALL', strike: 100, expirationDate: '2027-01-15', quantity: 1, multiplier: 100, action: 'BUY', side: 'OPEN', premium: 2, ...extra
})

test('fills of one contract add up, with the average opening price', () => {
    expect(computeNetOpenLegs([fill({}), fill({ quantity: 3, premium: 4 }), fill({ action: 'SELL', side: 'CLOSE', quantity: 1, premium: 9 })])).toEqual([
        { type: 'CALL', strike: 100, expirationDate: '2027-01-15', netQuantity: 3, multiplier: 100, avgOpenPremium: 3.5 }
    ])
})

test('sold contracts are negative, flat ones left out', () => {
    expect(computeNetOpenLegs([fill({ type: 'put', action: 'sell', side: 'open' }), fill({}), fill({ action: 'SELL', side: 'CLOSE' })])).toMatchObject([{ type: 'PUT', netQuantity: -1 }])
})

test('unusable rows are skipped, missing multipliers filled', () => {
    expect(computeNetOpenLegs([fill({ type: 'CASH' }), fill({ type: '' }), fill({ quantity: 0 }), fill({ side: 'ROLL' }), fill({ side: '' })])).toEqual([])
    expect(computeNetOpenLegs([fill({ multiplier: 0 }), fill({ type: 'STOCK', strike: null, expirationDate: '', multiplier: 0, quantity: 50 })]).map(leg => leg.multiplier)).toEqual([100, 1])
    expect(computeNetOpenLegs([fill({ action: 'SELL', side: 'CLOSE', premium: 3 })])).toMatchObject([{ netQuantity: -1, avgOpenPremium: 0 }])
})

test('expired contracts are dropped after their last day', () => {
    const legs = computeNetOpenLegs([fill({}), fill({ expirationDate: '2027-01-14' }), fill({ expirationDate: '' }), fill({ type: 'STOCK', strike: null, expirationDate: '' })])
    expect(filterUnexpired(legs, '2027-01-15').map(leg => `${leg.type} ${leg.expirationDate}`)).toEqual(['CALL 2027-01-15', 'CALL ', 'STOCK '])
})
