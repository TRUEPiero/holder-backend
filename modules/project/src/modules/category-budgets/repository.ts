import type { Prisma } from '@prisma/client'
import { externalExpense } from '../project/summary/repository'
import type { Status } from './entity'

type Tx = Prisma.TransactionClient
type Interval = { projectId: number, categoryId: number, startDate: Date, endDate: Date }

const include = { category: { select: { title: true, parentId: true, archivedAt: true } } } as const
export type Budget = Prisma.CategoryBudgetGetPayload<{ include: typeof include }>

function statusFilter(status: Status | undefined, now: Date): Prisma.CategoryBudgetWhereInput {
    switch (status) {
        case 'planned': return { startDate: { gt: now }, finishedAt: null }
        case 'active': return { startDate: { lte: now }, endDate: { gte: now }, finishedAt: null }
        case 'finished': return { OR: [{ endDate: { lt: now } }, { finishedAt: { not: null } }] }
        default: return {}
    }
}

export class CategoryBudgetRepository {
    category(tx: Tx, projectId: number, id: number) {
        return tx.category.findUnique({
            where: { projectId_id: { projectId, id } }, select: { archivedAt: true }
        })
    }

    overlap(tx: Tx, { projectId, categoryId, startDate, endDate }: Interval) {
        // Read this predicate in the same Serializable transaction as the insert.
        return tx.categoryBudget.findFirst({
            where: {
                projectId, categoryId, startDate: { lte: endDate }, endDate: { gte: startDate },
                OR: [{ finishedAt: null }, { finishedAt: { gte: startDate } }]
            },
            select: { id: true }
        })
    }

    create(tx: Tx, data: Interval & { amount: Prisma.Decimal }, actorId: number) {
        return tx.categoryBudget.create({
            data: { ...data, createdById: actorId, updatedById: actorId }, include
        })
    }

    find(tx: Tx, projectId: number, id: number) {
        return tx.categoryBudget.findFirst({ where: { projectId, id }, include })
    }

    list(tx: Tx, projectId: number, now: Date, status: Status | undefined, afterId: number, limit: number) {
        return tx.categoryBudget.findMany({
            where: { projectId, id: { gt: afterId }, ...statusFilter(status, now) },
            include, orderBy: { id: 'asc' }, take: limit + 1
        })
    }

    update(tx: Tx, { projectId, id, version }: Budget, changes: { amount: Prisma.Decimal } | { finishedAt: Date }, actorId: number) {
        return tx.categoryBudget.updateMany({
            where: { projectId, id, version, finishedAt: null },
            data: { ...changes, updatedById: actorId, version: { increment: 1 } }
        })
    }

    async expenses(tx: Tx, { projectId, categoryId, startDate }: Pick<Budget, 'projectId' | 'categoryId' | 'startDate'>, until: Date) {
        return tx.transaction.groupBy({
            by: ['type'], _sum: { amount: true },
            where: {
                ...externalExpense, cashbox: { projectId },
                createdAt: { gte: startDate, lte: until },
                category: { projectId, OR: [{ id: categoryId }, { parentId: categoryId }] }
            }
        })
    }
}
