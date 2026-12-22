import type { QuestionService } from '../assistant/questions'
import { Amount, type Money } from '../assistant/facts'

type Reply = Awaited<ReturnType<QuestionService['answer']>>
export type DetailedReply = Extract<Reply, { periodLabel: Date }>
type Translate = (key: string, args?: Record<string, string>) => string

// Group digits as text so even very large amounts retain every cent.
function money(value: Money | string) {
    const [whole, cents] = new Amount(value).toFixed(2).split('.')
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (cents === '00' ? '' : ',' + cents)
}

export function financialAnswer(reply: DetailedReply, hidden: boolean, t: Translate) {
    if (hidden) return [t(reply.template), t('hidden')]
    const month = new Intl.DateTimeFormat(reply.locale, {
        month: 'long', year: 'numeric', timeZone: reply.zone
    }).format(reply.periodLabel)
    const lines: string[] = []
    if (reply.template === 'budget') {
        lines.push(t('budget'))
        for (const budget of reply.parameters) {
            if (!budget.estimatedAt || !budget.pace) continue
            const date = (value: string | Date) => new Date(value).toLocaleDateString(reply.locale, {
                day: 'numeric', month: 'long', timeZone: 'UTC'
            })
            const title = 'categoryTitle' in budget ? budget.categoryTitle : t('accountBudget') + ' #' + budget.cashboxId
            lines.push('', title ?? t('budget'), t('budgetBalance', {
                limit: money(budget.amount), spent: money(new Amount(budget.amount).minus(budget.remaining)),
                remaining: money(budget.remaining)
            }), t('budgetPace', { pace: money(budget.pace), date: date(budget.estimatedAt), end: date(budget.endDate) }))
        }
        return lines
    }

    const target = reply.template === 'target' ? reply.parameters : null
    if (target) {
        lines.push(t('savingGoal', { target: money(target.monthlyTarget) }),
            t('monthlyFlow', { average: money(target.goal.average) }),
            new Amount(target.goal.gap).gt(0) ? t('missing', { gap: money(target.goal.gap) }) : t('covered'))
    }
    const options = reply.template === 'savings' ? reply.parameters : reply.parameters.options
    if (!options.length) return [...lines, t('noOptions')]
    lines.push('', t('savingMonth', { month }))
    for (const option of options) {
        const { categoryTitle, count, gross, variants } = option
        lines.push('', categoryTitle ?? t('uncategorized'), t('history', {
            count: String(count), gross: money(gross), average: money(gross.div(count))
        }))
        for (const variant of variants) {
            const args = { count: String(variant.target), fewer: String(count - variant.target), upper: money(variant.upper) }
            lines.push(t('scenario', args))
        }
        if (target && new Amount(target.goal.gap).gt(0)) {
            const best = Amount.max(...variants.map(v => v.upper))
            const gap = new Amount(target.goal.gap).minus(best)
            lines.push(gap.gt(0) ? t('stillNeeded', { gap: money(gap) }) : t('possible'))
        }
    }
    lines.push('', t('alternatives'))
    return lines
}
