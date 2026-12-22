import { describe, expect, test } from 'vitest'
import { blackScholesGreeks } from '@calculations/black-scholes'

// Reference values from the closed-form formulas with the exact error function:
// spot 100, strike 100, one year, volatility 20%, rate 5%.
const input = { spot: 100, strike: 100, dteDays: 365, sigma: 0.2, riskFreeRate: 0.05 }

describe('Black-Scholes Greeks', () => {
    test('call', () => {
        const greeks = blackScholesGreeks({ ...input, type: 'CALL' })
        expect(greeks.delta).toBeCloseTo(0.63683, 4)
        expect(greeks.vega).toBeCloseTo(0.37524, 4)
        expect(greeks.thetaPerDay).toBeCloseTo(-6.41403 / 365, 4)
    })

    test('put', () => {
        const greeks = blackScholesGreeks({ ...input, type: 'PUT' })
        expect(greeks.delta).toBeCloseTo(-0.36317, 4)
        expect(greeks.vega).toBeCloseTo(0.37524, 4)
        expect(greeks.thetaPerDay).toBeCloseTo(-1.65788 / 365, 4)
    })

    test('at expiration only intrinsic delta is left', () => {
        expect(blackScholesGreeks({ ...input, dteDays: 0, spot: 101, type: 'CALL' })).toEqual({ delta: 1, thetaPerDay: 0, vega: 0 })
        expect(blackScholesGreeks({ ...input, dteDays: 0, spot: 99, type: 'PUT' })).toEqual({ delta: -1, thetaPerDay: 0, vega: 0 })
        expect(blackScholesGreeks({ ...input, dteDays: 0, spot: 99, type: 'CALL' }).delta).toBe(0)
    })

    test('unusable inputs give zeros, not NaN', () => {
        expect(blackScholesGreeks({ ...input, spot: 0, type: 'CALL' })).toEqual({ delta: 0, thetaPerDay: 0, vega: 0 })
    })
})
