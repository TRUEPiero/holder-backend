import type { BudgetSchedule } from '@prisma/client'
import type { BudgetRepository } from '../budget/repository'
import type { CategoryBudgetRepository } from '../category-budgets/repository'
import { categorySpent } from '../category-budgets/entity'
import type { AlertBudget } from '../budget-notifications/repository'
import type { ReportRepository } from '../transaction/repositories/report'
import type { Tx } from './repository'
import { positive } from './entity'

export class BudgetPeriods {
    constructor(
        private readonly accounts: BudgetRepository,
        private readonly categories: CategoryBudgetRepository,
        private readonly reports: ReportRepository
    ) {}

    async spent(tx: Tx, projectId: number, row: AlertBudget, now: Date) {
        const end = new Date(Math.min(+now, +row.endDate, +(row.finishedAt ?? row.endDate)))
        if (end < row.startDate) return '0'
        if ('cashboxId' in row) {
            const totals = await this.reports.spending(projectId, row.cashboxId, row.startDate, end, row.amount, tx)
            return totals.spent
        }
        return categorySpent(await this.categories.expenses(tx, row, end)).toFixed()
    }

    async insert(tx: Tx, series: BudgetSchedule, endDate: Date, value: string) {
        const { cashboxId, categoryId, projectId, nextStart: startDate, title, description } = series
        const amount = positive(value)
        if (cashboxId) {
            if (await this.accounts.overlap(tx, cashboxId, startDate, endDate)) return null
            return this.accounts.create(tx, { cashboxId, amount, startDate, endDate,
                title: title ?? '', description: description ?? '' })
        }
        if (!categoryId) throw Error('Missing category')
        const range = { projectId, categoryId, startDate, endDate }
        if (await this.categories.overlap(tx, range)) return null
        return this.categories.create(tx, { ...range, amount }, series.executorId)
    }
}
