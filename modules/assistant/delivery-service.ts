import type { AssistantDelivery } from '@prisma/client'
import type { Transactions } from '../../src/repositories/transactions'
import type { i18n } from '../bot/core/i18n'
import type { DeliveryRepository } from './repositories/delivery'
import { conflict } from './repositories/commands'
import type { Tx } from './repositories/runs'
import type { AnalysisService } from './analysis-service'
import type { Snapshot } from './publication'
import { assistantCalendar, day } from './periods'
import { personalDefaults } from './preferences'
import { calendar } from '../bot/daily/calendar'

type Send = (recipient: string, text: string) => Promise<void>

export function quietUntil(now: Date, prefs: typeof personalDefaults) {
    if (!prefs.quietEnabled) return null
    const clock = calendar(prefs.zone)
    const start = clock.today(now, prefs.quietStart)
    const end = clock.today(now, prefs.quietEnd)
    if (start < end) return now >= start && now < end ? end : null
    return now >= start || now < end ? clock.next(now, prefs.quietEnd) : null
}

export function weeklySlot(now: Date, zone: string, weekday: number, time: string) {
    const dates = assistantCalendar(now, zone)
    const [hour, minute] = time.split(':').map(Number)
    const offset = (new Date(dates.today).getUTCDay() + 7 - weekday) % 7
    const date = dates.today - offset * day
    const due = calendar(zone).instant(date + (hour * 60 + minute) * 60000)
    const monday = date - (weekday - 1) * day
    return { due, key: 'week/' + new Date(monday - 7 * day).toISOString().slice(0, 10) }
}

export function deliveryResult(error: unknown, attempts: number) {
    if (error && typeof error === 'object' && 'error_code' in error) {
        if (error.error_code === 403) return { state: 'failed', disable: true, delay: 0 }
        if (error.error_code === 429 && attempts < 3) {
            const params = 'parameters' in error && error.parameters
            const delay = params && typeof params === 'object' && 'retry_after' in params ? Number(params.retry_after) : 60
            return { state: 'retry', disable: false, delay: Math.max(1, delay || 60) * 1000 }
        }
        return { state: 'failed', disable: false, delay: 0 }
    }
    return { state: 'unknown', disable: false, delay: 0 }
}

function risks(snapshot: Snapshot) {
    const events = []
    for (const payment of snapshot.payments) {
        if (!payment.urgent || +snapshot.asOf - +payment.detectedAt >= day) continue
        events.push({
            event: 'payment/' + (payment.relatedIds[0] ?? payment.transactionId), code: payment.code,
            amount: payment.amount, categoryId: payment.categoryId, priority: payment.code === 'D01' ? 0 : 1
        })
    }
    for (const budget of snapshot.budgets) {
        if (!budget.urgent) continue
        const category = 'categoryId' in budget
        events.push({
            event: (category ? 'category/' : 'cashbox/') + budget.id, code: 'A04', budgetId: budget.id,
            amount: budget.remaining, categoryId: category ? budget.categoryId : null, priority: 2
        })
    }
    return events.filter(r => snapshot.project.urgentTypes.includes(r.code) &&
        (r.categoryId === null || !snapshot.excluded.includes(r.categoryId)))
}

export class DeliveryService {
    constructor(private readonly transactions: Transactions, private readonly repo: DeliveryRepository,
        private readonly analysis: AnalysisService, private readonly messages: typeof i18n, private readonly clock: () => Date) {}

    async queue(tx: Tx, snapshot: Snapshot) {
        const { project, personal, asOf } = snapshot
        if (!project.recipient) return
        const slot = weeklySlot(asOf, personal.zone, project.weeklyDay, project.weeklyTime)
        if (project.weeklyEnabled && slot.due <= asOf && +asOf - +slot.due < day)
            await this.repo.enqueue(tx, project.id, project.revision, slot.key, 3, slot.due)
        for (const risk of risks(snapshot))
            await this.repo.enqueue(tx, project.id, project.revision, risk.event, risk.priority, asOf)
    }

    private async prepare(tx: Tx, row: AssistantDelivery, now: Date) {
        const skip = async () => { await this.repo.change(tx, row, 'skipped', now); return null }
        const profile = await this.repo.profile(tx, row.profileId)
        if (!profile?.enabled || profile.revision !== row.revision || !profile.recipient ||
            profile.user.telegramId !== profile.recipient || row.expiresAt <= now) return skip()
        const { userId, projectId } = profile
        const snapshot = await this.analysis.calculate(tx, { userId, projectId }, now)
        const prefs = snapshot.personal
        const until = quietUntil(now, prefs)
        if (until) {
            await this.repo.change(tx, row, 'pending', now, until)
            return null
        }
        const label = (name: string) => this.messages.t(prefs.locale, 'as-' + name)
        const text = [label('title') + ' · ' + profile.project.title.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 150)]
        const dates = assistantCalendar(now, prefs.zone)
        const range = dates.interval(dates.today, dates.today + day)
        if (row.event.startsWith('week/')) {
            if (!profile.weeklyEnabled) return skip()
            const week = snapshot.weeks.find(w => w.period.from.getTime() === calendar(prefs.zone).instant(Date.parse(row.event.slice(5))).getTime())
            if (!week) return skip()
            const reasons = snapshot.report.weekly.map(r => ({
                ...r, codes: r.codes.filter(c => snapshot.rules.enabled.has(c) && profile.allowedTopics.includes(c))
            })).filter(r => r.codes.length &&
                (r.categoryId === null || !snapshot.excluded.includes(r.categoryId))).slice(0, 3)
            const outcomes = await this.repo.results(tx, profile.id, now)
            if (!week.groups.size && week.income.isZero() && !reasons.length && !risks(snapshot).length && !outcomes.length)
                return skip()
            text.push(label('overview') + ' · ' + row.event.slice(5))
            if (!prefs.hideAmounts) text.push(label('income') + ' ' + week.income.toFixed(), label('expense') + ' ' + week.expense.toFixed())
            for (const item of reasons) {
                const category = snapshot.categories.find(c => c.id === item.categoryId)
                text.push(label(item.codes[0]) + ' ' + (category?.title ?? '') +
                    (!prefs.hideAmounts && item.delta ? ' · ' + item.delta : ''))
            }
            for (const match of snapshot.custom.filter(m => m.period === 'week' && profile.allowedTopics.includes(m.topic)
                && (m.categoryId === null || !snapshot.excluded.includes(m.categoryId))).slice(0, 3 - reasons.length))
                text.push(label(match.topic))
            const option = snapshot.savings[0]?.variants[0]
            if (profile.strategy !== 'observe' && option && !prefs.hideAmounts)
                text.push(label('upper') + ' ' + option.upper)
            for (const outcome of outcomes) {
                const result = outcome.result
                if (!prefs.hideAmounts && result && typeof result === 'object' && 'observed' in result && typeof result.observed === 'string')
                    text.push(label('observed') + ' ' + result.observed)
            }
        } else {
            const risk = risks(snapshot).find(r => r.event === row.event)
            if (!risk) return skip()
            if (risk.budgetId && await this.repo.blocked(tx, userId, projectId, risk.budgetId, risk.categoryId !== null, range.from))
                return skip()
            text.push(label(risk.code))
            const category = snapshot.categories.find(c => c.id === risk.categoryId)
            if (category) text.push(category.title)
            if (!prefs.hideAmounts) text.push(label(risk.code === 'A04' ? 'remaining' : 'amount') + ' ' + risk.amount)
        }
        if (!await this.repo.reserve(tx, userId, row.id, prefs.dailyLimit, now, range.from, range.to)) return skip()
        if (!await this.repo.change(tx, row, 'sending', now)) throw conflict()
        text.push('/assistant')
        return { recipient: profile.recipient, text: text.join('\n').slice(0, 3900) }
    }

    async deliver(send: Send, profileId?: number) {
        const row = await this.transactions.run(tx => this.repo.claim(tx, this.clock(), profileId))
        if (!row) return false
        const message = await this.transactions.serializable(conflict, tx => this.prepare(tx, row, this.clock()))
        if (!message) return true
        const sending = { ...row, state: 'sending' }
        let result = { state: 'sent', delay: 0, disable: false }
        try { await send(message.recipient, message.text) }
        catch (error) { result = deliveryResult(error, row.attempts + 1) }
        await this.transactions.run(async tx => {
            const now = this.clock()
            const next = new Date(+now + result.delay)
            await this.repo.change(tx, sending, next >= row.expiresAt && result.state === 'retry' ? 'failed' : result.state, now, next)
            if (result.disable) await this.repo.disable(tx, row)
        })
        return true
    }

    start(send: Send) {
        const poll = async () => {
            try {
                await this.transactions.run(tx => this.repo.cleanup(tx, this.clock()))
                for (let i = 0; i < 25; i++) if (!await this.deliver(send)) break
            } catch { console.error('[assistant] DELIVERY_FAILED') }
            finally { setTimeout(poll, 15000).unref() }
        }
        void poll()
    }
}
