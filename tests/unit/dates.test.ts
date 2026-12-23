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

test('expiry cutoff is the 21:00 UTC close on expiration day, not midnight', async () => {
    const d = await import('../../src/utils/dates')
    const exp = '2026-10-16'
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T00:30:00Z')), false, 'evening before in the US')
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T19:59:00Z')), false, '3:59 PM ET on expiration day')
    assert.equal(d.isPastExpiryCutoff(exp, new Date('2026-10-16T21:01:00Z')), true)
    assert.equal(d.isPastExpiryCutoff(new Date('2026-10-16'), new Date('2026-10-16T12:00:00Z')), false)
    assert.equal(d.isPastExpiryCutoff(null, new Date()), false)
})

