// @ts-nocheck — ported unchanged from scripts/check-dates-and-safety.mjs
import assert from 'node:assert/strict'
import { test } from 'vitest'

const inZone = async (tz, fn) => {
    const previous = process.env.TZ
    process.env.TZ = tz
    try { await fn() } finally { process.env.TZ = previous }
}

test('date-only strings display as their calendar day in every time zone', async () => {
    const d = await import('../../src/utils/dates')
    for (const tz of ['America/Los_Angeles', 'America/New_York', 'UTC', 'Europe/Berlin', 'Asia/Tokyo']) {
        await inZone(tz, () => {
            assert.equal(d.formatDate('2026-10-16'), 'Oct 16, 2026', tz)
            assert.equal(d.formatDateForInput('2026-10-16'), '2026-10-16', tz)
            assert.equal(d.getWeekKey(d.getWeekEndingFriday('2026-09-28')), '2026-10-02', `${tz}: Monday belongs to that week's Friday`)
            assert.equal(d.getWeekKey(d.getWeekEndingFriday('2026-10-02')), '2026-10-02', tz)
        })
    }
    assert.equal(d.formatDate(''), '—')
    assert.equal(d.formatDate('not a date'), '—')
})

test('DTE is whole calendar days: 1 the evening before expiry, 0 on expiration day', async () => {
    const d = await import('../../src/utils/dates')
    await inZone('America/New_York', () => {
        assert.equal(d.calendarDaysUntil('2026-10-16', new Date(2026, 9, 15, 21, 30)), 1, '9:30 PM ET the day before')
        assert.equal(d.calendarDaysUntil('2026-10-16', new Date(2026, 9, 16, 9, 30)), 0)
        assert.equal(d.calendarDaysUntil(new Date('2026-10-16'), new Date(2026, 9, 15, 21, 30)), 1, 'UTC-midnight Date from parseDateValue')
    })
    await inZone('Europe/Berlin', () => {
        assert.equal(d.calendarDaysUntil('2026-10-16', new Date(2026, 9, 16, 0, 30)), 0, '00:30 on expiration day')
    })
    assert.equal(d.calendarDaysUntil('', new Date()), null)
})

test('expiry cutoff is the market close on expiration day, not midnight', async () => {
    const d = await import('../../src/utils/dates')
    const exp = '2026-10-16'
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T00:30:00Z')), false, 'evening before in the US')
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T19:59:00Z')), false, '3:59 PM ET on expiration day')
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T20:01:00Z')), true, '4:01 PM ET')
    assert.equal(d.isPastExpiryCutoff(new Date('2026-10-16'), new Date('2026-10-16T12:00:00Z')), false)
    assert.equal(d.isPastExpiryCutoff(null, new Date()), false)
})

test('options stop trading at 4 PM New York time in summer and winter', async () => {
    const d = await import('../../src/utils/dates')
    const at = expiration => new Date(d.expiryCutoffTime(expiration)).toISOString()
    assert.equal(at('2026-07-17'), '2026-07-17T20:00:00.000Z')
    assert.equal(at('2026-12-18'), '2026-12-18T21:00:00.000Z')
    assert.equal(at('2026-03-06'), '2026-03-06T21:00:00.000Z', 'Friday before the clocks change')
    assert.equal(at('2026-03-13'), '2026-03-13T20:00:00.000Z', 'Friday after')
    assert.equal(at(new Date('2026-07-17')), '2026-07-17T20:00:00.000Z')
    assert.equal(d.expiryCutoffTime(''), null)
    assert.equal(d.isPastExpiryCutoff('2026-07-17', new Date('2026-07-17T20:01:00Z')), true)
    assert.equal(d.isPastExpiryCutoff('2026-07-17', new Date('2026-07-17T19:59:00Z')), false)
})

test('days held are calendar days, at least 1', async () => {
    const d = await import('../../src/utils/dates')
    for (const tz of ['America/Los_Angeles', 'UTC', 'Europe/Berlin']) {
        await inZone(tz, () => {
            for (const hour of [0, 9, 23]) {
                assert.equal(d.calendarDaysHeld('2026-12-21', null, new Date(2026, 11, 22, hour, 30)), 1, `${tz} ${hour}h: opened yesterday`)
                assert.equal(d.calendarDaysHeld('2026-12-22', null, new Date(2026, 11, 22, hour, 30)), 1, `${tz} ${hour}h: opened today`)
                // Clocks change on March 8 in the US and March 29 in Europe.
                assert.equal(d.calendarDaysHeld('2026-03-07', null, new Date(2026, 2, 9, hour, 30)), 2, tz)
                assert.equal(d.calendarDaysHeld('2026-03-28', null, new Date(2026, 2, 30, hour, 30)), 2, tz)
            }
            assert.equal(d.calendarDaysHeld('2026-11-02', '2026-11-12', new Date()), 10, tz)
        })
    }
    assert.equal(d.calendarDaysHeld('', null, new Date()), 0)
    assert.equal(d.calendarDaysHeld('2026-12-24', null, new Date(2026, 11, 22)), 0, 'opens in the future')
})
