import type { BudgetSchedule, Prisma } from '@prisma/client'
import type { Kind } from '../budget-notifications/entity'

export type Tx = Prisma.TransactionClient
export type Page = { afterId?: number, limit?: number }
function page({ afterId = 0, limit = 10 }: Page) {
    return { id: { gt: afterId }, take: limit + 1 }
}

export function target(row: BudgetSchedule) {
    if (row.cashboxId && row.sourceCashboxId)
        return { kind: 'cashbox' as const, targetId: row.cashboxId, sourceBudgetId: row.sourceCashboxId }
    if (row.categoryId && row.sourceCategoryId)
        return { kind: 'category' as const, targetId: row.categoryId, sourceBudgetId: row.sourceCategoryId }
    throw Error('Invalid schedule target')
}

export class RecurringRepository {
    async sources(tx: Tx, projectId: number, kind: Kind, now: Date, options: Page) {
        const { id, take } = page(options)
        const where = { id, endDate: { gte: now } }
        const orderBy = { id: 'asc' } as const
        if (kind === 'cashbox') {
            const rows = await tx.cashboxBudget.findMany({
                where: { ...where, isActive: true, cashbox: { projectId, archivedAt: null } },
                include: { cashbox: { select: { title: true } } }, orderBy, take
            })
            return rows.map(row => ({ id: row.id, targetId: row.cashboxId, title: row.title || row.cashbox.title,
                startDate: row.startDate, endDate: row.endDate, amount: row.amount.toFixed() }))
        }
        const rows = await tx.categoryBudget.findMany({
            where: { ...where, projectId, finishedAt: null, category: { archivedAt: null } },
            include: { category: { select: { title: true } } }, orderBy, take
        })
        return rows.map(row => ({ id: row.id, targetId: row.categoryId, title: row.category.title,
            startDate: row.startDate, endDate: row.endDate, amount: row.amount.toFixed() }))
    }

    find(tx: Tx, projectId: number, id: number) {
        return tx.budgetSchedule.findFirst({ where: { projectId, id } })
    }

    replay(tx: Tx, projectId: number, creatorId: number, key: string) {
        return tx.budgetSchedule.findUnique({ where: { projectId_creatorId_key: { projectId, creatorId, key } } })
    }

    create(tx: Tx, data: Prisma.BudgetScheduleUncheckedCreateInput) {
        return tx.budgetSchedule.create({ data })
    }

    async update(tx: Tx, row: BudgetSchedule, data: Prisma.BudgetScheduleUncheckedUpdateInput) {
        const { id, projectId, version, nextStart } = row
        const [updated] = await tx.budgetSchedule.updateManyAndReturn({
            where: { id, projectId, version, nextStart }, data: { ...data, version: { increment: 1 } }
        })
        return updated
    }

    list(tx: Tx, projectId: number, options: Page) {
        const { id, take } = page(options)
        return tx.budgetSchedule.findMany({ where: { projectId, id }, orderBy: { id: 'asc' }, take })
    }

    runs(tx: Tx, scheduleId: number, options: Page) {
        const { id, take } = page(options)
        return tx.budgetRun.findMany({ where: { scheduleId, id }, orderBy: { id: 'asc' }, take })
    }

    async latest(tx: Tx, row: BudgetSchedule) {
        const run = await tx.budgetRun.findFirst({
            where: { scheduleId: row.id, reason: null }, orderBy: { periodStart: 'desc' }
        })
        return run?.cashboxBudgetId ?? run?.categoryBudgetId ?? target(row).sourceBudgetId
    }

    record(tx: Tx, data: Prisma.BudgetRunUncheckedCreateInput) {
        return tx.budgetRun.create({ data })
    }

    due(tx: Tx, now: Date) {
        return tx.budgetSchedule.findMany({
            where: { enabled: true, nextStart: { lte: now }, OR: [{ retryAt: null }, { retryAt: { lte: now } }] },
            orderBy: [{ nextStart: 'asc' }, { id: 'asc' }], take: 25,
            select: { id: true, projectId: true, nextStart: true, version: true }
        })
    }

    consent(tx: Tx, scheduleId: number, userId: number) {
        return tx.budgetConsent.findUnique({ where: { scheduleId_userId: { scheduleId, userId } } })
    }

    saveConsent(tx: Tx, scheduleId: number, userId: number, enabled: boolean, recipient: string) {
        return tx.budgetConsent.upsert({
            where: { scheduleId_userId: { scheduleId, userId } },
            create: { scheduleId, userId, enabled, recipient },
            update: { enabled, recipient, version: { increment: 1 } }
        })
    }

    subscribers(tx: Tx, scheduleId: number, userIds: number[]) {
        return tx.budgetConsent.findMany({
            where: { scheduleId, enabled: true, userId: { in: userIds } },
            select: { userId: true, recipient: true, user: { select: { telegramId: true } } }
        })
    }

    subscribe(tx: Tx, data: Prisma.BudgetSubscriptionCreateManyInput[]) {
        return tx.budgetSubscription.createMany({ data })
    }
}
