const minute = 60_000
const day = 1440 * minute

export function validSchedule(time: string, zone: string) {
    if (!/^(0\d|1[01]):[0-5]\d$/.test(time) || !/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(zone)) return false
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone })
        return true
    } catch { return false }
}

// UTC fields here represent wall-clock labels, not elapsed time in the selected zone.
export function calendar(zone: string) {
    const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
    })
    function wall(ms: number) {
        const fields = Object.fromEntries(formatter.formatToParts(ms).map(p => [p.type, Number(p.value)]))
        return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute)
    }
    function instant(label: number) {
        // Try the offsets on both sides of a transition, earliest occurrence first.
        const candidates = [label - day, label + day].map(ms => label + ms - wall(ms)).sort((a,b) => a-b)
        for (const ms of candidates) if (wall(ms) === label) return new Date(ms)
        // Missing local minute. Locate the first real minute after the gap.
        let [lo, hi] = candidates
        while (hi - lo > minute) {
            const mid = lo + Math.floor((hi - lo) / (2 * minute)) * minute
            if (wall(mid) < label) lo = mid
            else hi = mid
        }
        return new Date(hi)
    }
    function midnight(now: Date) {
        return Math.floor(wall(now.getTime()) / day) * day
    }
    function runToday(now: Date, time: string) {
        const [h,m] = time.split(':').map(Number)
        return midnight(now) + (h * 60 + m) * minute
    }
    return {
        instant, midnight,
        today: (now: Date, time: string) => instant(runToday(now, time)),
        next(now: Date, time: string) {
            const label = runToday(now, time)
            const first = instant(label)
            return first > now ? first : instant(label + day)
        },
        window(now: Date) {
            const today = midnight(now)
            return {
                reportDate: new Date(today - day),
                start: instant(today - day),
                end: new Date(instant(today).getTime() - 1),
                expiresAt: instant(today + day)
            }
        }
    }
}
