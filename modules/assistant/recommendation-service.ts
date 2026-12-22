import { Amount, net, type Facts } from './facts'
import { assistantCalendar, day } from './periods'
import { conflict, invalid } from './repositories/commands'
import { json, type Tx } from './repositories/runs'
import type { FeedbackRepository } from './repositories/feedback'
import type { FactsRepository } from './repositories/facts'

export type Reaction = { version: number, action: 'view' | 'accept' | 'snooze' | 'hide', days?: number, variant?: number }

export function transition(status: string, input: Reaction) {
    if (status === 'expired' || status === 'hidden' || (status === 'accepted' && input.action !== 'hide')) throw conflict()
    if (input.action === 'snooze' ? ![1, 7, 30].includes(input.days ?? 0) : input.days !== undefined) throw invalid()
    if (input.variant !== undefined && input.action !== 'accept') throw invalid()
    return { view: 'viewed', accept: 'accepted', snooze: 'snoozed', hide: 'hidden' }[input.action]
}

export function outcomeWindows(at: Date, zone: string) {
    const { today, interval } = assistantCalendar(at, zone)
    return { before: interval(today - 28 * day, today), after: interval(today + day, today + 29 * day) }
}

export function totals(facts: Facts, categoryId: number, group: number[] | null) {
    const amount = (id: number) => {
        const row = facts.groups.get(id)
        return row ? net(row) : new Amount(0)
    }
    const total = group?.reduce((value, id) => value.plus(amount(id)), new Amount(0))
    return { category: amount(categoryId).toFixed(), group: total?.toFixed() ?? null, project: facts.expense.toFixed() }
}

export function difference(a: ReturnType<typeof totals>, b: ReturnType<typeof totals>) {
    const observed = new Amount(a.category).minus(b.category)
    const group = a.group !== null && b.group !== null ? new Amount(a.group).minus(b.group) : null
    return {
        observed: observed.toFixed(), groupDelta: group?.toFixed() ?? null,
        otherExpensesChange: group ? observed.minus(group).toFixed() : null,
        projectDelta: new Amount(a.project).minus(b.project).toFixed(), limitations: ['not_causal']
    }
}

export class RecommendationService {
    constructor(private readonly repo: FeedbackRepository, private readonly facts: FactsRepository) {}

    private async baseline(tx: Tx, projectId: number, categoryId: number, at: Date, zone: string) {
        const windows = outcomeWindows(at, zone)
        const categories = await this.facts.categories(tx, projectId)
        const parent = categories.find(c => c.id === categoryId)?.parentId
        const group = parent ? categories.filter(c => c.parentId === parent || c.id === parent)
            .map(c => c.id).sort((a,b) => a - b) : null
        const [facts] = await this.facts.windows(tx, projectId, [windows.before])
        return { windows, group, complete: facts.complete, totals: totals(facts, categoryId, group) }
    }

    async react(tx: Tx, profileId: number, projectId: number, zone: string, id: string, input: Reaction, now: Date) {
        const card = await this.repo.card(tx, profileId, id, now)
        if (card.version !== input.version) throw conflict()
        const status = transition(card.status, input)
        const dates = assistantCalendar(now, zone)
        const wake = input.days ? dates.interval(dates.today, dates.today + input.days * day).to : null
        await this.repo.transition(tx, profileId, id, card.version, status, wake, now)
        if (status === 'accepted') {
            const variant = input.variant !== undefined && Array.isArray(card.variants)
                ? card.variants[input.variant] : undefined
            if (card.topic === 'A05' && !variant) throw invalid()
            if (input.variant !== undefined && !variant) throw invalid()
            const data = variant && card.categoryId !== null
                ? await this.baseline(tx, projectId, card.categoryId, now, zone) : null
            const dueAt = data?.windows.after.to ?? null
            const tracking = data?.complete && dueAt && dueAt < card.expiresAt
            await this.repo.track(tx, {
                cardId: id, dueAt: tracking ? dueAt : null, status: tracking ? 'tracking' : 'not_applicable',
                baseline: json({ at: now, zone, variant, data }),
                ...(!tracking && { result: { reason: data ? 'insufficient_window' : 'not_measurable' } })
            })
        }
        const updated = await this.repo.card(tx, profileId, id, now)
        return { id, status, version: updated.version, outcome: updated.outcome }
    }

    async evaluate(tx: Tx, profileId: number, projectId: number, zone: string, now: Date) {
        for (const row of await this.repo.due(tx, profileId, now)) {
            const base = row.baseline
            const categoryId = row.card.categoryId
            if (!base || typeof base !== 'object' || Array.isArray(base) || typeof base.at !== 'string' || categoryId === null)
                throw conflict()
            const data = await this.baseline(tx, projectId, categoryId, new Date(base.at), zone)
            const [after] = await this.facts.windows(tx, projectId, [data.windows.after])
            const original = base.data
            if (base.zone !== zone || !after.complete || !Bun.deepEquals(original, json(data))) {
                await this.repo.finish(tx, row.cardId, 'inconclusive', { reason: 'scope_or_history_changed' })
                continue
            }
            const values = difference(data.totals, totals(after, categoryId, data.group))
            await this.repo.finish(tx, row.cardId, 'evaluated', json({ ...values, ...data.windows, planned: base.variant }))
        }
    }
}
