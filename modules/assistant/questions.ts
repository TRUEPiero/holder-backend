import { Amount, net } from './facts'
import { categoryChanges } from './observations'
import { assistantCalendar, day } from './periods'
import { simulate, savingsGoal } from './recommendations'
import type { FactsRepository } from './repositories/facts'
import type { QueryRepository } from './repositories/queries'
import type { Tx } from './repositories/runs'
import type { Snapshot } from './publication'
import { invalid } from './repositories/commands'

export type Question = {
    intent?: string, text?: string, locale?: string, categoryId?: number, category?: string,
    months?: number, period?: string, from?: string, to?: string, monthlyTarget?: string
}

const phrases = new Map([
    ['почему расходы выросли в этом месяце', 'growth'], ['why did spending increase this month', 'growth'],
    ['на чем можно сэкономить', 'savings'], ['where can we save', 'savings'],
    ['какие бюджеты под риском', 'budget'], ['which budgets are at risk', 'budget'],
    ['есть необычные операции', 'unusual'], ['any unusual payments', 'unusual'],
    ['в какие дни тратим больше', 'habits'], ['when do we spend more', 'habits'],
    ['как изменились накопления', 'progress'], ['how did savings change', 'progress']
])
const periods = new Map([
    ['сегодня', 'today'], ['today', 'today'], ['вчера', 'yesterday'], ['yesterday', 'yesterday'],
    ['эту неделю', 'week'], ['this week', 'week'], ['прошлую неделю', 'lastWeek'], ['last week', 'lastWeek'],
    ['этот месяц', 'month'], ['this month', 'month'], ['прошлый месяц', 'lastMonth'], ['last month', 'lastMonth']
])

function normal(text: string) {
    return text.normalize('NFKC').trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/gu, ' ').replace(/\?$/, '').trim()
}

export function parseQuestion(text: string): Question {
    const phrase = normal(text)
    const intent = phrases.get(phrase)
    if (intent) return { intent }
    const target = /^(?:как откладывать|how to save) (\d{1,35}(?:[.,]\d{1,2})?) (?:в месяц|per month)$/.exec(phrase)
    if (target) return { intent: 'target', monthlyTarget: target[1].replace(',', '.') }
    const match = /^(?:сколько потратили|how much did we spend)(?: (?:на|on) (.+?))? (?:за |in )?(.+)$/.exec(phrase)
    if (!match) return {}
    const category = match[1]
    const period = periods.get(match[2])
    if (period) return { intent: 'spending', category, period }
    const months = /^(\d{1,2}) (?:месяц|месяца|месяцев|months?)$/.exec(match[2])
    return months && +months[1] >= 1 && +months[1] <= 12
        ? { intent: 'spending', category, months: +months[1] } : {}
}

export function questionPeriod(input: Question, asOf: Date, zone: string) {
    const dates = assistantCalendar(asOf, zone)
    const today = dates.today
    if (input.from || input.to) {
        const start = Date.parse(input.from ?? '')
        const end = Date.parse(input.to ?? '')
        if (![start, end].every(Number.isFinite) || end < start || end > today || end - start >= 366 * day) throw invalid()
        const interval = dates.interval(start, end + day)
        return end === today ? { ...interval, to: asOf } : interval
    }
    if (input.months) return dates.months(input.months)
    if (input.period === 'lastWeek') return dates.week()
    if (input.period === 'lastMonth') return dates.months(1)
    if (input.period === 'yesterday') return dates.interval(today - day, today)
    const offset = input.period === 'week' ? (new Date(today).getUTCDay() + 6) % 7
        : input.period === 'month' ? new Date(today).getUTCDate() - 1 : 0
    return { ...dates.interval(today - offset * day, today + day), to: asOf }
}

export type Simulation = { monthlyTarget?: string, categoryId?: number, targetCount?: number,
    replacementCost?: string, excludedCategoryIds?: number[] }

export function simulation(snapshot: Snapshot, input: Simulation) {
    if (input.monthlyTarget !== undefined) {
        const options = snapshot.savings.filter(row => row.categoryId === null ||
            !input.excludedCategoryIds?.includes(row.categoryId))
        const choices = options.flatMap(row => row.variants.map(v => ({ categoryId: row.categoryId, net: v.net })))
        return { goal: savingsGoal(snapshot.months, new Amount(input.monthlyTarget), choices), options }
    }
    const pool = snapshot.savings.find(item => item.categoryId === input.categoryId)
    if (!pool || input.targetCount === undefined) throw invalid()
    return simulate(pool.count, pool.gross, input.targetCount,
        input.replacementCost === undefined ? undefined : new Amount(input.replacementCost))
}

export class QuestionService {
    constructor(private readonly facts: FactsRepository, private readonly queries: QueryRepository) {}

    async answer(tx: Tx, snapshot: Snapshot, request: Question) {
        const input = request.text ? parseQuestion(request.text) : request
        const { personal, asOf, categories, project, report } = snapshot
        const { userId, projectId } = project
        const locale = request.locale ?? personal.locale
        const named = <T extends { categoryId?: number | null }>(row: T) => ({
            ...row, categoryTitle: categories.find(c => c.id === row.categoryId)?.title
        })
        const details = <T extends 'budget' | 'savings' | 'target', P>(template: T, parameters: P) => ({
            status: 'answer', template, parameters, locale, zone: personal.zone, periodLabel: snapshot.months[0].period.from
        })
        const answer = (value: object | null) => ({
            periodLabel: undefined, status: value ? 'answer' : 'insufficient_history', template: input.intent, locale, parameters: value
        })
        const explain = async (reason: string, required = 0) => {
            const response = { ...answer(required ? null : []), reason }
            if (!required && input.intent !== 'savings') return response
            const period = questionPeriod({ period: 'month' }, asOf, personal.zone)
            const [month] = await this.facts.windows(tx, projectId, [period])
            const current = {
                income: month.income.toFixed(), expense: month.expense.toFixed(),
                net: month.income.minus(month.expense).toFixed(),
                ...(required && input.intent !== 'habits' && input.intent !== 'growth'
                    ? { months: snapshot.months.slice(0, required).filter(m => m.complete).length } : {}),
                ...(input.monthlyTarget ? { monthlyTarget: input.monthlyTarget } : {})
            }
            return { ...response, current }
        }
        switch (input.intent) {
            case 'spending': {
                const choices = categories.map(row => {
                    const parent = categories.find(c => c.id === row.parentId)
                    return { ...row, path: parent ? parent.title + ' / ' + row.title : row.title }
                }).filter(c => input.categoryId ? c.id === input.categoryId :
                    input.category && [normal(c.title), normal(c.path)].includes(normal(input.category)))
                if ((input.category || input.categoryId) && choices.length !== 1) return { status: 'clarify', choices }
                const period = questionPeriod(input, asOf, personal.zone)
                const [facts] = await this.facts.windows(tx, projectId, [period])
                const selected = choices[0]
                let amount = new Amount(0)
                let count = 0
                for (const [id, group] of facts.groups) {
                    if (selected && id !== selected.id && !categories.some(c => c.id === id && c.parentId === selected.id)) continue
                    amount = amount.plus(net(group))
                    count += group.count
                }
                return answer({ amount: amount.toFixed(), count, period, category: selected, complete: facts.complete })
            }
            case 'growth': {
                const prefix = assistantCalendar(asOf, personal.zone).prefix()
                const [current, ...history] = await this.facts.windows(tx, projectId, prefix.windows)
                if (!current.complete || history.some(f => !f.complete)) return explain('needGrowth', 3)
                const changes = categoryChanges(current, history, snapshot.rules.comparison)
                if (!changes.length) return explain('noGrowth')
                const other = changes.slice(3).reduce((n, c) => n.plus(c.delta ?? 0), new Amount(0))
                return answer({ ...prefix, top: changes.slice(0, 3).map(named), other: other.toFixed() })
            }
            case 'savings':
                if (project.strategy === 'observe') return explain('observe')
                if (snapshot.months.slice(0, 4).some(m => !m.complete)) return explain('needSavings', 4)
                return snapshot.savings.length ? details('savings', snapshot.savings.map(named)) : explain('noSavings')
            case 'target': {
                if (!input.monthlyTarget) throw invalid()
                const result = simulation(snapshot, input)
                return 'goal' in result && result.goal
                    ? details('target', { monthlyTarget: input.monthlyTarget, goal: result.goal, options: result.options.map(named) })
                    : explain('needTarget', 3)
            }
            case 'budget': {
                const risks = snapshot.budgets.filter(b => b.urgent)
                if (!snapshot.budgets.length) return explain('noBudget')
                return risks.length ? details('budget', risks.map(row => 'categoryId' in row ? named(row) : row)) : explain('noRisk')
            }
            case 'unusual': return snapshot.payments.length ? answer(snapshot.payments.map(named)) : explain('noUnusual')
            case 'habits': return report.habits ? answer(report.habits) : explain('needHabits', 8)
            case 'progress':
                if (!report.stability) return explain('needProgress', 6)
                return answer({
                ...report.stability, accepted: await this.queries.reactions(tx, { userId, projectId }, asOf)
            })
            default: return { status: 'unsupported', examples: [...phrases.keys()].filter(k => /[а-я]/.test(k) === (locale === 'ru')) }
        }
    }
}
