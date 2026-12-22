import { Amount, type Money } from './facts'
import { day } from './periods'
import { median } from './observations'

export const alertRules = {
    horizonHours: 72, lookbackDays: 14, minSamples: 7, madThreshold: '3.5',
    minDelta: '1000', zeroMadMultiplier: '2', windowSeconds: 300
}

export function budgetWindow(start: Date, now: Date, lookback = 14) {
    const end = Math.floor(now.getTime() / day) * day
    const from = Math.max(Math.ceil(start.getTime() / day) * day, end - lookback * day)
    return { from: new Date(from), to: new Date(end), days: Math.max(0, (end - from) / day) }
}

export function exhaustion(now: Date, end: Date, remaining: Money, spent: Money, days: number, hours = 72) {
    const pace = days >= 3 ? spent.div(days) : null
    const actual = { remaining: remaining.toFixed(), pace: pace?.toFixed() ?? null }
    if (!pace?.gt(0) || !remaining.gt(0) || now >= end) return { ...actual, urgent: false, estimatedAt: null }
    const delay = remaining.times(day).div(pace)
    const early = delay.lt(end.getTime() - now.getTime())
    return {
        ...actual, urgent: early && delay.lte(hours * 3600000),
        estimatedAt: early ? new Date(now.getTime() + delay.ceil().toNumber()).toISOString() : null
    }
}

export function anomaly(amount: Money, history: Money[], rules = alertRules) {
    const sample = history.slice(-100)
    if (sample.length < rules.minSamples) return null
    const typical = median(sample)
    const mad = median(sample.map(value => value.minus(typical).abs()))
    const delta = amount.minus(typical)
    if (!delta.gt(0) || delta.lt(rules.minDelta)) return null
    if (mad.isZero() ? amount.lt(typical.times(rules.zeroMadMultiplier))
        : delta.times('0.6745').lt(mad.times(rules.madThreshold))) return null
    return { median: typical.toFixed(), mad: mad.toFixed(), sampleSize: sample.length }
}

export type Payment = {
    id: number, cashboxId: number, categoryId: number | null, type: 'expense' | 'income',
    createdAt: Date, amount: Money, description: string | null
}

type Signal = {
    code: 'A06' | 'D01', detectedAt: Date, transactionId: number, categoryId: number | null,
    amount: string, urgent: boolean, relatedIds: number[], anomaly: ReturnType<typeof anomaly>
}

function normalized(text: string | null) {
    return text?.trim().toLowerCase().replace(/\s+/gu, ' ') ?? ''
}

// Input is ordered by timestamp and id. Descriptions never leave this function.
export function paymentSignals(rows: Payment[], since: Date, rules = alertRules) {
    const samples = new Map<number | null, Payment[]>()
    const groups = new Map<string, { first: Payment, signal?: Signal }>()
    const signals = new Map<number, Signal>()
    for (const row of rows) {
        const { cashboxId, type, categoryId, createdAt, id } = row
        const amount = new Amount(row.amount)
        const sample = samples.get(categoryId) ?? []
        const cutoff = createdAt.getTime() - 90 * day
        const unusual = type === 'expense' && createdAt >= since
            ? anomaly(amount, sample.filter(p => p.createdAt.getTime() >= cutoff).map(p => new Amount(p.amount)), rules)
            : null
        if (type === 'expense') samples.set(categoryId, [...sample.slice(-99), row])
        if (createdAt.getTime() < since.getTime() - rules.windowSeconds * 1000) continue
        const key = [cashboxId, type, categoryId, amount.toFixed()].join('/')
        const group = groups.get(key)
        const signal = { categoryId, detectedAt: createdAt, amount: amount.toFixed(), transactionId: id, anomaly: unusual }
        if (!group || createdAt.getTime() - group.first.createdAt.getTime() > rules.windowSeconds * 1000) {
            groups.set(key, { first: row })
            if (unusual) signals.set(id, { ...signal, code: 'A06', urgent: true, relatedIds: [] })
            continue
        }
        if (createdAt < since || group.first.id === id) continue
        const text = normalized(group.first.description)
        const urgent = !!text && text === normalized(row.description)
        const firstId = group.first.id
        const combined = group.signal ?? {
            ...signal, code: 'D01', urgent: false, relatedIds: [firstId],
            anomaly: signals.get(firstId)?.anomaly ?? unusual
        }
        combined.urgent ||= urgent
        combined.relatedIds.push(id)
        group.signal = combined
        signals.set(firstId, combined)
    }
    return [...signals.values()]
}
