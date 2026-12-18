import { Prisma, type DailySubscription } from '@prisma/client'
import type { Transactions } from '../../../src/repositories/transactions'
import type { SnapshotRepository } from './repositories/snapshot'
import type { UserService } from '../../user/src/modules/user/services'
import { AccessDeniedError } from '@common/errors'
import type { SummaryAccess } from '../../project/src/modules/project/summary/access'
import type * as queries from '../../project/src/modules/project/summary/repository'
import { externalExpense } from '../../project/src/modules/project/summary/repository'
import { budgetInsights } from '../../project/src/modules/budget/insights'
import { calendar } from './calendar'

const Decimal = Prisma.Decimal.clone({ precision: 100 })
type Tx = Prisma.TransactionClient
type Subscription = Pick<DailySubscription, 'projectId' | 'userId' | 'recipient' | 'zone'>

export class SnapshotService {
    constructor(
        private readonly transactions: Transactions,
        private readonly repo: SnapshotRepository,
        private readonly access: SummaryAccess,
        private readonly summary: typeof queries,
        private readonly users: UserService
    ) {}

    async recipientFor(sub: Subscription) {
        const actor = await this.users.getTelegramUser({ telegramId: sub.recipient })
        if (!actor || actor.getId() !== sub.userId || actor.getTelegramId() !== sub.recipient) throw new AccessDeniedError()
        return actor
    }

    private async activeBudgets(tx: Tx, projectId: number, now: Date) {
        const result = []
        let after = 0
        const cashbox = { projectId, archivedAt: null } as const
        while (true) {
            const budgets = await this.repo.budgets(tx, after, cashbox, now)
            if (!budgets.length) break
            const rows = await this.repo.expenses(tx, cashbox, budgets, now)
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

    async snapshot(sub: Subscription, now: Date) {
        const actor = await this.recipientFor(sub)
        const { projectId } = sub
        const { start, end, reportDate } = calendar(sub.zone).window(now)
        const filter = { projectId, start, end, cashboxIds: undefined }
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, filter)
            const project = await this.repo.project(tx, projectId)
            const { balance } = await this.summary.balancesAtEnd(tx, filter)
            const period = { cashbox: { projectId }, createdAt: { gte: start, lte: end } }
            const { income } = await this.summary.incomeTotals(tx, period)
            const groups = await this.summary.categoryGroups(tx, projectId, { ...period, ...externalExpense })
            const expense = groups.reduce((sum, group) => sum.plus(group.amount), new Decimal(0))
            const top = groups.filter(g => new Decimal(g.amount).gt(0)).sort((a,b) =>
                new Decimal(b.amount).cmp(a.amount) || (a.categoryId ?? Infinity) - (b.categoryId ?? Infinity)
            ).slice(0, 3)
            return {
                title: project.title, date: reportDate.toISOString().slice(0,10), now, locale: actor.getLocale(),
                income: income.toFixed(), expense: expense.toFixed(), balance, top,
                budgets: await this.activeBudgets(tx, projectId, now)
            }
        }, { isolationLevel: 'RepeatableRead' })
    }
}
