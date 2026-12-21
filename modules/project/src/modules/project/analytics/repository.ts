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

type Movement = { step: number, cashboxId: number, net: Prisma.Decimal }

async function movementsByStep(tx: Client, filter: AnalyticsFilter, ids: number[]) {
    const { points, end, projectId } = filter
    const steps = points.map(() => [] as Movement[])
    if (!ids.length) return steps

    // Prisma groupBy cannot group a timestamp by UTC date. Aggregate in PostgreSQL
    // so the snapshot needs one round trip and never loads individual postings.
    // Later postings undo at the final point, even when it falls mid-day.
    const rows = await tx.$queryRaw<Movement[]> `
        SELECT CASE WHEN t."createdAt" > ${end.toISOString()}::timestamp
                    THEN ${points.length - 1}::int
                    ELSE t."createdAt"::date - ${points[0].toISOString()}::timestamp::date - 1
               END AS step,
               t.cashbox_id AS "cashboxId",
               SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) AS net
        FROM "transaction" t
        JOIN cashbox c ON c.id = t.cashbox_id
        WHERE c.project_id = ${projectId} AND c.id = ANY(${ids}::int[])
          AND t."createdAt" > ${points[0].toISOString()}::timestamp
        GROUP BY 1, 2`
    for (const row of rows) steps[row.step].push(row)
    return steps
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
    const steps = await movementsByStep(tx, filter, accounts.map(account => account.id))
    for (let index = points.length - 1; index >= 0; index--) {
        const point = points[index]
        for (const row of steps[index]) {
            const balance = balances.get(row.cashboxId)
            if (!balance) throw new Error('Missing account in snapshot')
            balances.set(row.cashboxId, balance.minus(row.net))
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
    }
    return result.reverse()
}
