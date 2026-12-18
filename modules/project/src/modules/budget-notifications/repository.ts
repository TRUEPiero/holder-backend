import type { Prisma } from '@prisma/client'
import type { Target, Kind } from './entity'

type Tx = Prisma.TransactionClient
type Setting = { enabled: boolean, recipient: string, thresholds: number[] }

function ids({ projectId, kind, budgetId }: Target) {
    return {
        projectId, cashboxBudgetId: kind === 'cashbox' ? budgetId : null,
        categoryBudgetId: kind === 'category' ? budgetId : null
    }
}

export class BudgetNotificationRepository {
    // Prisma has no row-lock mode. Keep the aggregate in a separate statement
    // so ReadCommitted sees payments committed while we waited for this budget.
    async lock(tx: Tx, { projectId, kind, budgetId }: Target) {
        if (kind === 'cashbox') {
            await tx.$queryRaw`SELECT b.id FROM cashbox_budget b JOIN cashbox c ON c.id=b."cashboxId"
                WHERE b.id=${budgetId} AND c.project_id=${projectId} FOR UPDATE OF b`
        } else {
            await tx.$queryRaw`SELECT id FROM category_budget
                WHERE id=${budgetId} AND "projectId"=${projectId} FOR UPDATE`
        }
    }

    budget(tx: Tx, { projectId, kind, budgetId }: Target) {
        if (kind === 'cashbox') return tx.cashboxBudget.findFirst({
            where: { id: budgetId, cashbox: { projectId, archivedAt: null } },
            include: { cashbox: { select: { title: true } } }
        })
        return tx.categoryBudget.findFirst({
            where: { id: budgetId, projectId },
            include: { category: { select: { title: true, archivedAt: true } } }
        })
    }

    async affected(tx: Tx, projectId: number, cashboxId: number | null, categories: number[], now: Date) {
        const period = { startDate: { lte: now }, endDate: { gte: now } }
        const order = { orderBy: { id: 'asc' }, select: { id: true } } as const
        const accounts = cashboxId === null ? [] : await tx.cashboxBudget.findMany({
            where: { cashboxId, cashbox: { projectId }, isActive: true, ...period }, ...order
        })
        const groups = !categories.length ? [] : await tx.categoryBudget.findMany({
            where: { projectId, finishedAt: null, ...period, category: {
                OR: [{ id: { in: categories } }, { children: { some: { id: { in: categories } } } }]
            } }, ...order
        })
        const targets = (kind: Kind, rows: { id: number }[]) =>
            rows.map(({ id }) => ({ projectId, kind, budgetId: id }))
        return [...targets('cashbox', accounts), ...targets('category', groups)]
    }

    async choices(tx: Tx, projectId: number, kind: Kind, afterId: number, now: Date) {
        const where = { id: { gt: afterId }, endDate: { gte: now } }
        const page = { take: 9, orderBy: { id: 'asc' } } as const
        if (kind === 'cashbox') {
            const rows = await tx.cashboxBudget.findMany({
                where: { ...where, isActive: true, cashbox: { projectId, archivedAt: null } },
                select: { id: true, title: true, endDate: true, cashbox: { select: { title: true } } }, ...page
            })
            return rows.map(row => ({ id: row.id, title: row.title || row.cashbox.title, endDate: row.endDate }))
        }
        const rows = await tx.categoryBudget.findMany({
            where: { ...where, projectId, finishedAt: null, category: { archivedAt: null } },
            select: { id: true, endDate: true, category: { select: { title: true } } }, ...page
        })
        return rows.map(row => ({ id: row.id, title: row.category.title, endDate: row.endDate }))
    }

    recipient(tx: Tx, id: number) {
        return tx.user.findUniqueOrThrow({ where: { id }, select: { telegramId: true } })
    }

    setting(tx: Tx, target: Target, userId: number) {
        return tx.budgetSubscription.findFirst({ where: { ...ids(target), userId } })
    }

    subscribers(tx: Tx, target: Target) {
        return tx.budgetSubscription.findMany({
            where: { ...ids(target), enabled: true },
            select: { id: true, userId: true, recipient: true, version: true, thresholds: true,
                reached: { select: { threshold: true } } }
        })
    }

    save(tx: Tx, target: Target, userId: number, current: { id: number, version: number } | null, data: Setting) {
        if (!current) return tx.budgetSubscription.create({ data: { ...ids(target), userId, ...data } })
        return tx.budgetSubscription.update({
            where: { id: current.id, userId, version: current.version },
            data: { ...data, version: { increment: 1 } }
        })
    }

    async stop(tx: Tx, userId: number) {
        await tx.budgetConsent.updateMany({
            where: { userId, enabled: true }, data: { enabled: false, version: { increment: 1 } }
        })
        return tx.budgetSubscription.updateMany({
            where: { userId, enabled: true }, data: { enabled: false, version: { increment: 1 } }
        })
    }

    mark(tx: Tx, data: Prisma.BudgetThresholdCreateManyInput[]) {
        return tx.budgetThreshold.createMany({ data, skipDuplicates: true })
    }

    enqueue(tx: Tx, data: Prisma.BudgetDeliveryCreateManyInput[]) {
        return tx.budgetDelivery.createMany({ data })
    }
}

export type AlertBudget = NonNullable<Awaited<ReturnType<BudgetNotificationRepository['budget']>>>
