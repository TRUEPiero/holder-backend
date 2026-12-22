import type { AnalysisService } from './analysis-service'
import { Amount } from './facts'
import { rank, type Candidate } from './recommendations'
import type { ProfileKey } from './preferences'

export type Snapshot = Awaited<ReturnType<AnalysisService['snapshot']>>
export type Feedback = Parameters<typeof rank>[2]
type Insight = Candidate & { evidence: object, variants: object[] }

export function publication(key: ProfileKey, snapshot: Snapshot, history: Feedback) {
    const { asOf, weeks, months, savings, report, project, payments, budgets, excluded } = snapshot
    const insights: Insight[] = []
    function add(topic: string, categoryId: number | null, subject: string, evidence: object,
        effect: string | null = null, urgent = false, variants: object[] = [], customKey?: string, priority?: number) {
        if (!snapshot.rules.enabled.has(topic) || !project.allowedTopics.includes(topic)) return
        if (categoryId !== null && excluded.includes(categoryId)) return
        const id = customKey ? 'custom/' + customKey + '/' + categoryId + '/' + subject : topic + '/' + subject
        insights.push({
            topic, id, customKey, priority: priority ?? snapshot.rules.priorities[topic], reason: subject, categoryId, evidence, asOf, variants, urgent,
            sufficient: true, effect: effect === null ? null : new Amount(effect)
        })
    }
    for (const [groups, period] of [[report.weekly, weeks[0].period], [report.monthly, months[0].period]] as const) {
        for (const group of groups) {
            const code = group.codes.find(c => snapshot.rules.enabled.has(c) && project.allowedTopics.includes(c))
            if (code) add(code, group.categoryId, period.from.toISOString() + '/' + group.categoryId, { ...group, period })
        }
    }
    for (const row of savings) {
        const { categoryId, gross, count, variants } = row
        add('A05', categoryId, months[0].period.from.toISOString() + '/save/' + categoryId,
            { gross: gross.toFixed(), count, period: months[0].period }, null, false, variants)
    }
    for (const row of payments) {
        if (row.categoryId !== null && excluded.includes(row.categoryId)) continue
        add(row.code, row.categoryId, 'payment/' + (row.relatedIds[0] ?? row.transactionId), row, null, row.urgent)
    }
    for (const row of budgets) {
        const category = 'categoryId' in row ? row.categoryId : null
        if (!row.estimatedAt || (category !== null && excluded.includes(category))) continue
        add('A04', category, (category === null ? 'account/' : 'category/') + row.id, row, null, row.urgent)
    }
    const label = months[0].period.from.toISOString()
    if (report.habits) add('A07', null, 'weekdays/' + weeks[0].period.from.toISOString(), report.habits)
    if (report.stability) {
        const { deficits, current, previous } = report.stability
        if (deficits >= snapshot.rules.params.A09.deficitMonths) add('A09', null, 'income/' + label, report.stability)
        if (current.rate && previous.rate && new Amount(current.rate).minus(previous.rate).abs()
            .gte(snapshot.rules.params.A10.differencePoints)) add('A10', null, 'savings/' + label, report.stability)
    }
    for (const match of snapshot.custom) {
        const existing = insights.find(row => row.reason === match.subject && row.topic === match.topic)
        if (existing) existing.evidence = { ...existing.evidence, match }
        else add(match.topic, match.categoryId, match.subject, { match }, null, false, [], match.key, match.priority)
    }
    const policy = { ...project, ...key, excludedCategoryIds: excluded }
    const ranked = rank(insights, policy, history, months[0].expense, asOf)
    const totals = (windows: typeof weeks) => windows.map(({ period, income, expense, complete }) =>
        ({ period, income: income.toFixed(), expense: expense.toFixed(), complete }))
    const payload = {
        asOf, ruleVersion: snapshot.ruleVersion, zone: snapshot.personal.zone, weeks: totals(weeks), months: totals(months),
        report, reasons: project.strategy === 'debt' ? ['debt_register_unavailable'] : [],
        highlights: ranked.slice(0, 3).map(r => r.id)
    }
    return { insights, ranked, payload }
}
