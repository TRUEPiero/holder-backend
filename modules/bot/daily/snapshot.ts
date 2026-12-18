import { Prisma, type DailySubscription } from '@prisma/client'
import db from '@common/prisma'
import { AccessDeniedError } from '@common/errors'
import { container } from '../../containers'
import { authorizeSummary } from '../../project/src/modules/project/summary/access'
import { balancesAtEnd, categoryGroups, externalExpense, incomeTotals } from '../../project/src/modules/project/summary/repository'
import { budgetInsights } from '../../project/src/modules/budget/insights'
import { calendar } from './calendar'

const Decimal = Prisma.Decimal.clone({ precision: 100 })
type Tx = Prisma.TransactionClient
type Subscription = Pick<DailySubscription, 'projectId' | 'userId' | 'recipient' | 'zone'>

export async function recipientFor(sub: Subscription) {
    const actor = await container.userService.getTelegramUser({ telegramId: sub.recipient })
    if (!actor || actor.getId() !== sub.userId || actor.getTelegramId() !== sub.recipient) throw new AccessDeniedError()
    return actor
}

async function activeBudgets(tx: Tx, projectId: number, now: Date) {
    const result = []
    let after = 0
    const cashbox = { projectId, archivedAt: null }
    while (true) {
        const budgets = await tx.cashboxBudget.findMany({
            where: { id: { gt: after }, cashbox, isActive: true, startDate: { lte: now }, endDate: { gte: now } },
            select: { id: true, cashboxId: true, startDate: true, endDate: true, amount: true,
                isActive: true, cashbox: { select: { title: true } } },
            orderBy: { id: 'asc' }, take: 100
        })
        if (!budgets.length) break
        const rows = await tx.transaction.groupBy({
            by: ['cashboxId', 'type'], _sum: { amount: true },
            where: { cashbox, AND: [externalExpense, { OR: budgets.map(b => ({
                cashboxId: b.cashboxId, createdAt: { gte: b.startDate, lte: now }
            })) }] }
        })
        const expenses = new Map<number, Prisma.Decimal>()
        for (const row of rows) {
            const amount = new Decimal(row._sum.amount ?? 0)
            const signed = row.type === 'expense' ? amount : amount.negated()
            expenses.set(row.cashboxId, signed.plus(expenses.get(row.cashboxId) ?? 0))
        }
        for (const budget of budgets) {
            const spent = expenses.get(budget.cashboxId) ?? new Decimal(0)
            const remaining = new Decimal(budget.amount).minus(spent).toFixed()
            const totals = { spent: spent.toFixed(), amount: budget.amount.toFixed(), remaining }
            const { dailyRecommendation } = budgetInsights(budget, totals, now)
            result.push({ title: budget.cashbox.title, remaining, dailyRecommendation })
        }
        if (budgets.length < 100) break
        after = budgets[budgets.length - 1].id
    }
    return result
}

export async function snapshot(sub: Subscription, now: Date) {
    const actor = await recipientFor(sub)
    const { projectId } = sub
    const { start, end, reportDate } = calendar(sub.zone).window(now)
    const filter = { projectId, start, end, cashboxIds: undefined }
    return db.$transaction(async tx => {
        await authorizeSummary(tx, actor, filter)
        const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { title: true } })
        const { balance } = await balancesAtEnd(tx, filter)
        const period = { cashbox: { projectId }, createdAt: { gte: start, lte: end } }
        const { income } = await incomeTotals(tx, period)
        const groups = await categoryGroups(tx, projectId, { ...period, ...externalExpense })
        const expense = groups.reduce((sum, group) => sum.plus(group.amount), new Decimal(0))
        const top = groups.filter(g => new Decimal(g.amount).gt(0)).sort((a,b) =>
            new Decimal(b.amount).cmp(a.amount) || (a.categoryId ?? Infinity) - (b.categoryId ?? Infinity)
        ).slice(0, 3)
        return {
            title: project.title, date: reportDate.toISOString().slice(0,10), now, locale: actor.getLocale(),
            income: income.toFixed(), expense: expense.toFixed(), balance, top,
            budgets: await activeBudgets(tx, projectId, now)
        }
    }, { isolationLevel: 'RepeatableRead' })
}
