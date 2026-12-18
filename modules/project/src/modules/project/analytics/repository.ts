import { Prisma } from '@prisma/client'
import { categoryGroups, externalExpense, incomeTotals, selectedAccounts } from '../summary/repository'
import type { AnalyticsFilter } from './contract'
import { calculateMetrics, compareExpenses } from './calculations'

const Decimal = Prisma.Decimal.clone({ precision: 80 })
type Client = Prisma.TransactionClient

export async function spending(tx: Client, filter: AnalyticsFilter) {
    const { projectId, previous } = filter
    const cashbox = selectedAccounts(filter)
    const period = { cashbox, createdAt: { gte: filter.start, lte: filter.end } }
    const before = await categoryGroups(tx, projectId, {
        cashbox, createdAt: { gte: previous.start, lte: previous.end }, ...externalExpense
    })
    const current = await categoryGroups(tx, projectId, { ...period, ...externalExpense })
    const comparison = {
        start: previous.start.toISOString(),
        end: previous.end.toISOString(),
        ...compareExpenses(before, current)
    }

    // Only original purchases contribute to the average, even if subsequently reversed.
    const purchases = await tx.transaction.aggregate({
        where: { ...period, ...externalExpense, type: 'expense' },
        _sum: { amount: true }, _count: true
    })
    const { income } = await incomeTotals(tx, period)
    const metrics = calculateMetrics({
        income: income.toFixed(),
        expense: comparison.expense.current,
        purchaseAmount: purchases._sum.amount?.toFixed() ?? '0',
        purchaseCount: purchases._count,
        days: filter.points.length
    })
    return { comparison, metrics }
}

export async function dailyBalances(tx: Client, filter: AnalyticsFilter) {
    const { points } = filter
    const cashbox = {
        ...selectedAccounts(filter),
        createdAt: { lte: filter.end },
        OR: [{ archivedAt: null }, { archivedAt: { gt: points[0] } }]
    }
    const accounts = await tx.cashbox.findMany({
        where: cashbox,
        select: { id: true, title: true, balance: true, createdAt: true, archivedAt: true },
        orderBy: { id: 'asc' }
    })

    // Start from today's stored balances. Keep closed accounts until their earlier snapshots are built.
    const balances = new Map(accounts.map(account => [account.id, new Decimal(account.balance)]))
    const result = []
    let upper: Date | undefined
    for (const point of [...points].reverse()) {
        if (accounts.length) {
            const movements = await tx.transaction.groupBy({
                by: ['cashboxId', 'type'],
                where: { cashbox, createdAt: { gt: point, lte: upper } },
                _sum: { amount: true }
            })
            for (const row of movements) {
                const balance = balances.get(row.cashboxId)
                if (!balance) throw new Error('Missing account in snapshot')
                const amount = row._sum.amount ?? 0
                balances.set(row.cashboxId, row.type === 'income' ? balance.minus(amount) : balance.plus(amount))
            }
        }
        let total = new Decimal(0)
        const cashboxes = []
        for (const account of accounts) {
            if (account.createdAt > point || (account.archivedAt && account.archivedAt <= point)) continue
            const balance = balances.get(account.id)
            if (!balance) throw new Error('Missing historical balance')
            total = total.plus(balance)
            cashboxes.push({ id: account.id, title: account.title, balance: balance.toFixed() })
        }
        const asOf = point.toISOString()
        result.push({ date: asOf.slice(0, 10), asOf, balance: total.toFixed(), cashboxes })
        upper = point
    }
    return result.reverse()
}
