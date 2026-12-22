import { test, expect } from 'bun:test'
import { difference, transition, outcomeWindows } from '../modules/assistant/recommendation-service'

test('28 full days on either side exclude the acceptance day', () => {
    const windows = outcomeWindows(new Date('2026-03-10T12:00Z'), 'America/New_York')
    expect(windows.before.days).toBe(28)
    expect(windows.after.days).toBe(28)
    expect(windows.after.from.toISOString()).toBe('2026-03-11T04:00:00.000Z')
    expect(difference({ category: '10800', group: '12000', project: '18000' },
        { category: '7200', group: '9600', project: '17000' })).toMatchObject({
        observed: '3600', groupDelta: '2400', otherExpensesChange: '1200', projectDelta: '1000'
    })
})

test('accepted recommendations may be hidden, not accepted twice', () => {
    expect(transition('accepted', { action: 'hide', version: 1 })).toBe('hidden')
    expect(() => transition('accepted', { action: 'accept', version: 1 })).toThrow()
    expect(() => transition('viewed', { action: 'snooze', version: 1, days: 3 })).toThrow()
    expect(transition('viewed', { action: 'snooze', version: 1, days: 7 })).toBe('snoozed')
})
