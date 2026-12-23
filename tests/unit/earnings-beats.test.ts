// "3 of 4 beats" counts only quarters with a reported result.
import { expect, it } from 'vitest'
import { countEarningsBeats } from '../../src/ui/tables/position-detail-panel'

const quarter = (surprisePercent: number | null) => ({ period: '', quarter: 1, year: 2026, actual: null, estimate: null, surprisePercent })

it('leaves out quarters without a result', () => {
    expect(countEarningsBeats([quarter(null), quarter(5), quarter(-3), quarter(0)])).toEqual({ beats: 2, reported: 3 })
})
