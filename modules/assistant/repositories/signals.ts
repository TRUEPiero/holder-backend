import type { Prisma } from '@prisma/client'
import { externalExpense, externalIncome } from '../../project/src/modules/project/summary/repository'
import { Amount } from '../facts'
import { alertRules, budgetWindow } from '../signals'
import { day } from '../periods'

type Tx = Prisma.TransactionClient

export class SignalRepository {
    async recent(tx: Tx, projectId: number, asOf: Date, since: Date, seconds: number) {
        const scope = {
            cashbox: { projectId },
            cancelTransferIncome: null, cancelTransferExpense: null,
            NOT: [
                { transferExpense: { cancelAt: { not: null } } },
                { transferIncome: { cancelAt: { not: null } } }
            ]
        }
        const start = new Date(+since - seconds * 1000)
        const rows = await tx.transaction.findMany({
            where: {
                ...scope, createdAt: { gte: start, lte: asOf },
                OR: [externalExpense, externalIncome]
            },
            select: { id: true, categoryId: true, cashboxId: true, type: true, amount: true,
                createdAt: true, description: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
        })
        const needed = new Set(rows.filter(r => r.type === 'expense').map(r => r.categoryId))
        const history: typeof rows = []
        const counts = new Map<number | null, number>()
        const lower = new Date(+since - 90 * day)
        let cursor: number | undefined
        while (needed.size) {
            const ids = [...needed].filter(id => id !== null)
            const purchases = await tx.transaction.findMany({
                where: {
                    ...scope, ...externalExpense, type: 'expense', createdAt: { gte: lower, lt: start },
                    AND: [{ OR: [{ categoryId: { in: ids } }, ...(needed.has(null) ? [{ categoryId: null }] : [])] }]
                },
                select: { id: true, categoryId: true, cashboxId: true, type: true, amount: true, createdAt: true },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500,
                ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 })
            })
            for (const row of purchases) {
                cursor = row.id
                if (!needed.has(row.categoryId)) continue
                history.push({ ...row, description: null })
                const seen = (counts.get(row.categoryId) ?? 0) + 1
                counts.set(row.categoryId, seen)
                if (seen === 100) needed.delete(row.categoryId)
            }
            if (purchases.length < 500) break
        }
        return history.reverse().concat(rows)
    }

    private async spent(tx: Tx, scope: Prisma.TransactionWhereInput, from: Date, to: Date) {
        const rows = await tx.transaction.groupBy({
            by: ['type'], _sum: { amount: true },
            where: { ...scope, ...externalExpense, createdAt: { gte: from, lt: to } }
        })
        let value = new Amount(0)
        for (const row of rows) {
            const amount = row._sum.amount ?? 0
            value = row.type === 'expense' ? value.plus(amount) : value.minus(amount)
        }
        return value
    }

    async budgets(tx: Tx, projectId: number, now: Date, rules = alertRules) {
        const active = { finishedAt: null, startDate: { lte: now }, endDate: { gt: now } }
        const select = { id: true, startDate: true, endDate: true, amount: true }
        const accounts = await tx.cashboxBudget.findMany({
            where: { ...active, isActive: true, cashbox: { projectId, archivedAt: null } },
            select: { ...select, cashboxId: true }
        })
        const categories = await tx.categoryBudget.findMany({
            where: { ...active, projectId, category: { archivedAt: null } },
            select: { ...select, categoryId: true }
        })
        const results = []
        for (const budget of [...accounts, ...categories]) {
            const scope = 'cashboxId' in budget
                ? { cashbox: { projectId }, cashboxId: budget.cashboxId }
                : { cashbox: { projectId }, category: { projectId,
                    OR: [{ id: budget.categoryId }, { parentId: budget.categoryId }] } }
            const window = budgetWindow(budget.startDate, now, rules.lookbackDays)
            const total = await this.spent(tx, scope, budget.startDate, new Date(+now + 1))
            const spent = await this.spent(tx, scope, window.from, window.to)
            results.push({ budget, remaining: new Amount(budget.amount).minus(total), spent, days: window.days })
        }
        return results
    }
}
