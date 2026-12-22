import type { DayExpense } from '../observations'
import { calendar } from '../../bot/daily/calendar'
import { day } from '../periods'
import type { Prisma } from '@prisma/client'
import { externalExpense, incomeTotals } from '../../project/src/modules/project/summary/repository'
import { Amount, emptyGroup, net, type Facts } from '../facts'
import { covered, type Interval } from '../periods'

type Tx = Prisma.TransactionClient

export class FactsRepository {
    async savingsPool(tx: Tx, projectId: number, period: Interval) {
        const rows = await tx.transaction.groupBy({
            by: ['categoryId'], _count: true, _sum: { amount: true },
            where: {
                ...externalExpense, type: 'expense', cashbox: { projectId },
                createdAt: { gte: period.from, lt: period.to },
                NOT: { transferExpense: { cancelAt: { not: null } } }
            }
        })
        return rows.map(row => ({
            categoryId: row.categoryId, count: row._count, gross: new Amount(row._sum.amount ?? 0)
        }))
    }

    categories(tx: Tx, projectId: number) {
        return tx.category.findMany({ where: { projectId }, select: { id: true, parentId: true, title: true } })
    }

    async weekdays(tx: Tx, projectId: number, period: Interval) {
        const clock = calendar(period.zone)
        const start = clock.midnight(period.from)
        const days = new Map<string, DayExpense>()
        let after = 0
        while (true) {
            const rows = await tx.transaction.findMany({
                where: {
                    ...externalExpense, cashbox: { projectId }, id: { gt: after },
                    createdAt: { gte: period.from, lt: period.to }
                },
                select: { id: true, categoryId: true, type: true, createdAt: true, amount: true },
                orderBy: { id: 'asc' }, take: 1000
            })
            for (const row of rows) {
                after = row.id
                const index = (clock.midnight(row.createdAt) - start) / day
                const key = index + '/' + row.categoryId
                const entry = days.get(key) ?? {
                    week: Math.floor(index / 7), weekday: index % 7 + 1, categoryId: row.categoryId,
                    amount: new Amount(0), purchase: false
                }
                if (row.type === 'expense') {
                    entry.purchase = true
                    entry.amount = entry.amount.plus(row.amount)
                } else entry.amount = entry.amount.minus(row.amount)
                days.set(key, entry)
            }
            if (rows.length < 1000) return [...days.values()]
        }
    }

    async windows(tx: Tx, projectId: number, periods: Interval[]): Promise<Facts[]> {
        const project = await tx.project.findUniqueOrThrow({
            where: { id: projectId, archivedAt: null },
            select: {
                createdAt: true,
                cashboxes: { select: { createdAt: true, archivedAt: true }, orderBy: { createdAt: 'asc' } }
            }
        })
        const facts: Facts[] = []
        for (const period of periods) {
            const complete = covered(period, project.createdAt, project.cashboxes)
            facts.push(await this.window(tx, projectId, period, complete))
        }
        return facts
    }

    private async window(tx: Tx, projectId: number, period: Interval, complete: boolean): Promise<Facts> {
        const scope = { cashbox: { projectId }, createdAt: { gte: period.from, lt: period.to } }
        const { income } = await incomeTotals(tx, scope)
        const where = { ...scope, ...externalExpense }
        const totals = await tx.transaction.groupBy({
            by: ['categoryId', 'type'], where, _count: true, _sum: { amount: true },
            orderBy: { categoryId: 'asc' }
        })
        const active = await tx.transaction.groupBy({
            by: ['categoryId'], _max: { amount: true },
            where: { ...where, type: 'expense', NOT: { transferExpense: { cancelAt: { not: null } } } }
        })
        const groups: Facts['groups'] = new Map()
        for (const row of totals) {
            const group = groups.get(row.categoryId) ?? emptyGroup()
            const amount = new Amount(row._sum.amount ?? 0)
            if (row.type === 'expense') {
                group.count = row._count
                group.gross = amount
            } else group.refunds = amount
            groups.set(row.categoryId, group)
        }
        for (const row of active) {
            const group = groups.get(row.categoryId)
            if (group) group.largest = new Amount(row._max.amount ?? 0)
        }
        let expense = new Amount(0)
        for (const group of groups.values()) expense = expense.plus(net(group))
        return { period, complete, income: new Amount(income), expense, groups }
    }
}
