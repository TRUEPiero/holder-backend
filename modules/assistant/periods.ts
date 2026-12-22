import { calendar } from '../bot/daily/calendar'

export const day = 86_400_000
export type Interval = { from: Date, to: Date, days: number, zone: string }

export function assistantCalendar(asOf: Date, zone: string) {
    const clock = calendar(zone)
    const today = clock.midnight(asOf)
    const date = new Date(today)
    const monday = today - (date.getUTCDay() + 6) % 7 * day

    function interval(start: number, end: number): Interval {
        return { from: clock.instant(start), to: clock.instant(end), zone, days: (end - start) / day }
    }

    function week(offset = 1) {
        const start = monday - offset * 7 * day
        return interval(start, start + 7 * day)
    }

    function first(offset: number) {
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - offset, 1)
    }

    function months(count: number, offset = 1) {
        return interval(first(offset + count - 1), first(offset - 1))
    }

    function prefix() {
        const completed = date.getUTCDate() - 1
        const offsets = [0, 1, 2, 3]
        const days = Math.min(completed, ...offsets.map(i => months(1, i).days))
        return {
            truncated: days < completed,
            windows: offsets.map(i => interval(first(i), first(i) + days * day))
        }
    }

    return { today, interval, week, months, prefix }
}

export function covered(period: Interval, created: Date, accounts: { createdAt: Date, archivedAt: Date | null }[]) {
    if (created > period.from || !period.days) return false
    let cursor = period.from
    for (const account of accounts) {
        if (account.createdAt > cursor) return false
        if (!account.archivedAt || account.archivedAt >= period.to) return true
        if (account.archivedAt > cursor) cursor = account.archivedAt
    }
    return false
}
