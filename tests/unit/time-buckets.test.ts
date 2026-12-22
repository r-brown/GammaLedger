import { describe, expect, test } from 'vitest'
import { bucketKeyOf, bucketLabel, defaultGranularityFor, enumerateBuckets, rollUpBuckets, rollUpNestedBuckets } from '@calculations/time-buckets'

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

describe('time buckets', () => {
    test('weeks start on Monday, also across a year end', () => {
        expect(bucketKeyOf('2026-12-22', 'week')).toBe('2026-12-21')
        expect(bucketKeyOf('2027-01-03', 'week')).toBe('2026-12-28')
        expect(bucketKeyOf('2026-12-22', 'month')).toBe('2026-12')
        expect(bucketKeyOf('2026-12-22', 'day')).toBe('2026-12-22')
    })

    test('impossible dates are dropped', () => {
        for (const granularity of ['day', 'week', 'month'] as const) expect(bucketKeyOf('', granularity)).toBe('')
        expect(bucketKeyOf('2026-02-30', 'day')).toBe('')
        expect(bucketKeyOf('2026-13-01', 'month')).toBe('')
    })

    test('amounts are added per bucket in date order', () => {
        const byDate = new Map([['2026-12-01', 5], ['2026-11-30', 7], ['2026-12-31', -2], ['bad', 100]])
        expect([...rollUpBuckets(byDate, 'month')]).toEqual([['2026-11', 7], ['2026-12', 3]])
    })

    test('categories are added per bucket, largest first', () => {
        const byDate = new Map([
            ['2026-12-01', new Map([['CSP', 10], ['Wheel', -40]])],
            ['2026-12-05', new Map([['CSP', 5]])]
        ])
        const [[key, categories]] = [...rollUpNestedBuckets(byDate, 'month')]
        expect(key).toBe('2026-12')
        expect([...categories]).toEqual([['Wheel', -40], ['CSP', 15]])
    })

    test('empty periods stay on the axis, weekends do not', () => {
        expect(enumerateBuckets(day('2026-12-17'), day('2026-12-22'), 'day'))
            .toEqual(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22'])
        expect(enumerateBuckets(day('2026-10-31'), day('2027-01-01'), 'month'))
            .toEqual(['2026-10', '2026-11', '2026-12', '2027-01'])
        expect(enumerateBuckets(day('2026-12-19'), day('2026-12-20'), 'day')).toEqual(['2026-12-19'])
    })

    test('labels and default grain', () => {
        expect(bucketLabel('2026-12', 'month')).toBe('Dec 26')
        expect(bucketLabel('2026-12-07', 'week')).toBe('Dec 7')
        expect(bucketLabel('?', 'day')).toBe('?')
        expect(['7D', 'mtd', '3M', 'ALL'].map(defaultGranularityFor)).toEqual(['day', 'day', 'week', 'month'])
    })
})

test('categories without a usable date are dropped, months come in order', () => {
    const one = (amount: number) => new Map([['CSP', amount]])
    const months = rollUpNestedBuckets(new Map([['2026-12-01', one(1)], ['2026-10-05', one(2)], ['bad', one(9)], ['2026-11-05', one(3)]]), 'month')
    expect([...months.keys()]).toEqual(['2026-10', '2026-11', '2026-12'])
    expect([...rollUpBuckets(new Map([['2026-12-01', 1], ['2026-10-05', 2], ['2026-11-05', 3]]), 'day').keys()]).toEqual(['2026-10-05', '2026-11-05', '2026-12-01'])
})

test('a weekend alone still has a bucket, unknown keys are shown as they are', () => {
    expect(enumerateBuckets(day('2026-12-19'), day('2026-12-20'), 'day')).toEqual(['2026-12-19'])
    expect(bucketLabel('2026-13', 'month')).toBe('13 26')
    expect(bucketLabel('bad', 'day')).toBe('bad')
})
