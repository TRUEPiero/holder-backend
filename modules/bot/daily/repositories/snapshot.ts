import type { Prisma } from '@prisma/client'
import { externalExpense } from '../../../project/src/modules/project/summary/repository'

type Tx = Prisma.TransactionClient
type Accounts = { projectId: number, archivedAt: null }

export class SnapshotRepository {
    budgets(tx: Tx, after: number, cashbox: Accounts, now: Date) {
        return tx.cashboxBudget.findMany({
            where: { id: { gt: after }, cashbox, isActive: true, startDate: { lte: now }, endDate: { gte: now } },
            select: { id: true, cashboxId: true, startDate: true, endDate: true, amount: true,
                isActive: true, cashbox: { select: { title: true } } },
            orderBy: { id: 'asc' }, take: 100
        })
    }

    expenses(tx: Tx, cashbox: Accounts, budgets: { cashboxId: number, startDate: Date }[], now: Date) {
        return tx.transaction.groupBy({
            by: ['cashboxId', 'type'], _sum: { amount: true },
            where: { cashbox, AND: [externalExpense, { OR: budgets.map(b => ({
                cashboxId: b.cashboxId, createdAt: { gte: b.startDate, lte: now }
            })) }] }
        })
    }

    project(tx: Tx, projectId: number) {
        return tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { title: true } })
    }
}
