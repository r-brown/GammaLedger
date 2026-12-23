import { expect, test } from 'vitest'
import { generateMonteCarloProjection } from '@calculations/monte-carlo'
import { summarizeTradeReturns } from '@calculations/trade-returns'
import { seededRandom, simulateTrades } from './helpers/random'

const { shocks } = summarizeTradeReturns(simulateTrades(20000, index => 1 + (index * 37) % 90, 0, 0.01, 3))

test('the same random numbers give the same projection', () => {
    const run = () => generateMonteCarloProjection(shocks, { random: seededRandom(5) })
    expect(run()).toEqual(run())
    expect(run()!.labels).toHaveLength(60)
})

test('the spread after 60 days matches the daily deviation of the trades', () => {
    const { percentiles } = generateMonteCarloProjection(shocks, { simulations: 4000, random: seededRandom(5) })!
    // The 10th and 90th percentile of a normal distribution are 2 * 1.2816 deviations apart.
    const spread = (Math.log(percentiles.p90[59]) - Math.log(percentiles.p10[59])) / 2.5631
    expect(Math.abs(spread / (0.01 * Math.sqrt(60)) - 1)).toBeLessThan(0.1)
})

test('percentiles are ordered; nothing to resample gives no projection', () => {
    const { p10, p25, p50, p75, p90 } = generateMonteCarloProjection(shocks, { periods: 5, random: seededRandom(1) })!.percentiles
    p10.forEach((low, day) => expect([low, p25[day], p50[day], p75[day], p90[day]]).toEqual([low, p25[day], p50[day], p75[day], p90[day]].sort((a, b) => a - b)))
    expect(generateMonteCarloProjection([])).toBeNull()
    expect(generateMonteCarloProjection([Number.NaN])).toBeNull()
})

test('worked example: one possible return, and a loss of everything stops at 5% left', () => {
    expect(generateMonteCarloProjection([0.1], { periods: 2, simulations: 3 })!.percentiles.p50).toEqual([1.1, 1.21])
    expect(generateMonteCarloProjection([-3], { periods: 1, simulations: 3 })!.percentiles.p10).toEqual([0.05])
    // Half of two accounts doubles, half stays: the median lies between.
    const draws = [0, 0.9][Symbol.iterator]()
    expect(generateMonteCarloProjection([0, 1], { periods: 1, simulations: 2, random: () => draws.next().value! })!.percentiles.p50).toEqual([1.5])
})
