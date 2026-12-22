import { alternatives, excludedTree } from './recommendations'
import { Amount } from './facts'
import type { Tx } from './repositories/runs'
import type { SignalRepository } from './repositories/signals'
import type { RuleRepository } from './repositories/rules'
import { compile, financialRules, matches } from './rules'
import { exhaustion, paymentSignals } from './signals'
import { day } from './periods'
import type { observations } from './observations'
import type { Transactions } from '../../src/repositories/transactions'
import type { AssistantPreferences } from './service'
import type { FactsRepository } from './repositories/facts'
import type { ProfileKey } from './preferences'
import { assistantCalendar } from './periods'

export class AnalysisService {
    constructor(
        private readonly transactions: Transactions,
        private readonly preferences: AssistantPreferences,
        private readonly facts: FactsRepository,
        private readonly analyzer: typeof observations,
        private readonly signals: SignalRepository,
        private readonly rules: RuleRepository
    ) {}

    snapshot(key: ProfileKey, asOf: Date) {
        return this.transactions.run(tx => this.calculate(tx, key, asOf), { isolationLevel: 'RepeatableRead' })
    }

    async calculate(tx: Tx, key: ProfileKey, asOf: Date) {
        const { personal, project } = await this.preferences.requireEnabled(tx, key)
        const active = await this.rules.active(tx, key.projectId)
        const rules = compile(active.payload)
        const dates = assistantCalendar(asOf, personal.zone)
        const weeks = await this.facts.windows(tx, key.projectId, [1, 2, 3, 4, 5, 6, 7, 8].map(dates.week))
        const months = await this.facts.windows(tx, key.projectId, [1, 2, 3, 4, 5, 6].map(i => dates.months(1, i)))
        const days = await this.facts.weekdays(tx, key.projectId, {
            ...weeks[0].period, from: weeks[7].period.from, days: 56
        })
        const report = this.analyzer.analyze({ weeks, months, days, comparison: rules.comparison })
        const custom = [
            ...financialRules(rules, 'week', weeks.slice(0, 5), report.stability?.deficits),
            ...financialRules(rules, 'month', months.slice(0, 4), report.stability?.deficits)
        ]
        const categories = await this.facts.categories(tx, key.projectId)
        const excluded = excludedTree(project.excludedCategoryIds, categories)
        const pool = await this.facts.savingsPool(tx, key.projectId, months[0].period)
        const savings = pool.flatMap(row => {
            if (row.categoryId !== null && excluded.includes(row.categoryId)) return []
            const history = months.slice(1, 4)
            if (!months[0].complete || history.some(m => !m.complete)) return []
            const previous = history.reduce((n, m) => n + (m.groups.get(row.categoryId)?.count ?? 0), 0)
            const variants = alternatives(row.count, row.gross, new Amount(previous).div(history.length), rules.reductions, rules.params.A05.minPurchases)
            return variants.length ? [{ ...row, variants }] : []
        })
        const previous = project.lastRiskAt
        // Old incidents are never eligible for a new alert after a prolonged outage.
        const since = new Date(Math.max(+asOf - 2 * day, Math.min(+asOf - day, previous?.getTime() ?? +asOf)))
        const rows = await this.signals.recent(tx, key.projectId, asOf, since, rules.alerts.windowSeconds)
        const payments = paymentSignals(rows, since, rules.alerts)
            .filter(row => rules.enabled.has(row.code) && project.allowedTopics.includes(row.code)
                && (row.categoryId === null || !excluded.includes(row.categoryId)))
        const budgets = (await this.signals.budgets(tx, key.projectId, asOf, rules.alerts)).map(item => ({
            ...item.budget,
            ...exhaustion(asOf, item.budget.endDate, item.remaining, item.spent, item.days, rules.alerts.horizonHours)
        }))
        for (const budget of budgets) {
            const remaining = new Amount(budget.remaining)
            const amount = new Amount(budget.amount)
            const category = 'categoryId' in budget ? budget.categoryId : null
            const subject = (category === null ? 'account/' : 'category/') + budget.id
            custom.push(...matches(rules, 'budget', 'currentBudget', subject, category, {
                remaining, usedPercent: amount.gt(0) ? amount.minus(remaining).times(100).div(amount) : null,
                hoursToExhaustion: budget.estimatedAt ? new Amount(Date.parse(budget.estimatedAt) - +asOf).div(3600000) : null
            }))
        }
        const enabled = (code: string) => rules.enabled.has(code) && project.allowedTopics.includes(code)
        const eligible = budgets.filter(b => enabled('A04') && (!('categoryId' in b) || !excluded.includes(b.categoryId)))
        return { personal, project, asOf, weeks, months, report, payments, budgets: eligible, categories, excluded,
            savings: enabled('A05') ? savings : [], custom, rules, ruleVersion: active.version }
    }
}
