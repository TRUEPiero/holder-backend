import { AppError } from '@common/errors'
import { Amount, type Money, type Facts } from './facts'
import { sum } from './observations'
import { day } from './periods'
import type { ProfileKey } from './preferences'

export function simulate(count: number, gross: Money, target: number, replacement?: Money) {
    if (!Number.isInteger(target) || target < 0 || target > count || count < 1 || replacement?.lt(0))
        throw new AppError('INVALID_SIMULATION', 422, 'Invalid target or replacement cost')
    const upper = gross.times(count - target).div(count)
    const net = replacement === undefined ? null : upper.minus(replacement)
    return {
        count, target, upper: upper.toFixed(2), replacement: replacement?.toFixed() ?? null,
        net: net?.toFixed(2) ?? null, annual: net?.times(12).toFixed(2) ?? null,
        moreExpensive: net?.lt(0) ?? null
    }
}

export function alternatives(count: number, gross: Money, usual: Money, reductions = [15, 25, 50], minimum = 5) {
    if (count < minimum || usual.gte(count)) return []
    const targets = new Set(reductions.map(percent => count - Math.floor(count * percent / 100)))
    targets.add(usual.ceil().toNumber())
    return [...targets].filter(k => k < count).map(k => simulate(count, gross, k))
}

type Scenario = { categoryId: number | null, net: string | null }
export function savingsGoal(months: Facts[], goal: Money, scenarios: Scenario[]) {
    if (months.length < 3 || months.slice(0, 3).some(m => !m.complete)) return null
    const average = sum(months.slice(0, 3).map(m => m.income.minus(m.expense))).div(3)
    const gap = Amount.max(0, goal.minus(average))
    const best = new Map<number | null, Money>()
    for (const { categoryId, net } of scenarios) {
        if (net !== null) best.set(categoryId, Amount.max(best.get(categoryId) ?? 0, net))
    }
    const remaining = Amount.max(0, gap.minus(sum([...best.values()])))
    return { average: average.toFixed(2), gap: gap.toFixed(2), remaining: remaining.toFixed(2) }
}

export type Candidate = {
    id: string, topic: string, categoryId: number | null, reason: string, asOf: Date,
    effect: Money | null, urgent: boolean, sufficient: boolean, priority?: number, customKey?: string
}
type Response = ProfileKey & Pick<Candidate, 'topic' | 'categoryId'> & {
    card: string, action: 'accepted' | 'hidden', at: Date
}
type Policy = ProfileKey & {
    strategy: string, allowedTopics: string[], excludedCategoryIds: number[]
}
const primary: Record<string, string[]> = {
    control: ['A04', 'D01'], save: ['A01', 'A05'], accumulate: ['A05', 'A10'], debt: ['A09', 'A10']
}

export function excludedTree(ids: number[], categories: { id: number, parentId: number | null }[]) {
    const excluded = new Set(ids)
    for (const category of categories) {
        if (category.parentId !== null && excluded.has(category.parentId)) excluded.add(category.id)
    }
    return [...excluded]
}

export function rank(candidates: Candidate[], policy: Policy, history: Response[], expenses: Money, now: Date) {
    const latest = new Map<string, Response>()
    for (const item of history) {
        if (item.projectId !== policy.projectId || item.userId !== policy.userId
            || +item.at <= +now - 90 * day || item.at > now) continue
        const previous = latest.get(item.card)
        if (!previous || previous.at < item.at) latest.set(item.card, item)
    }
    const scored = []
    for (const item of candidates) {
        if (item.categoryId !== null && policy.excludedCategoryIds.includes(item.categoryId)) continue
        if (!policy.allowedTopics.includes(item.topic) || !item.sufficient || policy.strategy === 'observe') continue
        const reactions = [...latest.values()].filter(r => r.topic === item.topic)
        const accepted = reactions.filter(r => r.action === 'accepted').length
        const hides = reactions.filter(r => r.action === 'hidden' && r.categoryId === item.categoryId)
        if (hides.some(r => r.card === item.id)) continue
        if (!item.urgent && hides.length >= 2 && hides.some(r => +r.at > +now - 30 * day)) continue
        const relevance = policy.strategy === 'custom' || primary[policy.strategy]?.includes(item.topic) ? 1 : 0.5
        const impact = Amount.min(1, (item.effect?.abs() ?? new Amount(0)).div(Amount.max(1, expenses.abs())))
        const interest = new Amount(accepted + 1).div(reactions.length + 2)
        const urgency = item.urgent ? 1 : 0
        const score = new Amount(relevance).times('0.25').plus('0.20').plus(impact.times('0.25'))
            .plus(interest.times('0.15')).plus(new Amount(urgency).times('0.15'))
        const components = { relevance, confidence: 1, impact: impact.toFixed(), interest: interest.toFixed(), urgency }
        scored.push({ ...item, components, score })
    }
    scored.sort((a, b) => b.score.cmp(a.score) || (b.priority ?? 50) - (a.priority ?? 50) || +b.asOf - +a.asOf || a.id.localeCompare(b.id))
    const seen = new Set<string>()
    return scored.filter(item => {
        if (seen.has(item.reason)) return false
        seen.add(item.reason)
        return true
    })
}
