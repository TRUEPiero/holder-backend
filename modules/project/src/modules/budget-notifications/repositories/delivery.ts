import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient
type Owner = { id: number, claim: string, state: 'preparing' | 'sending' }
type Terminal = 'sent' | 'failed' | 'unknown' | 'skipped'
const clear = { levels: [], amount: null, spent: null, claim: null, leaseUntil: null }
export const maxAttempts = 5
const lease = (now: Date) => new Date(+now + 120_000)

function ready(now: Date): Prisma.BudgetDeliveryWhereInput {
    return { OR: [
        { state: 'pending', nextAt: { lte: now } },
        { state: 'preparing', leaseUntil: { lte: now }, attempts: { lt: maxAttempts } }
    ] }
}

export class BudgetDeliveryRepository {
    constructor(private readonly db: PrismaClient) {}

    async recover(now: Date) {
        const leaseUntil = { lte: now }
        const unknown = await this.db.budgetDelivery.updateMany({
            where: { state: 'sending', leaseUntil },
            data: { ...clear, state: 'unknown', reason: 'LEASE_EXPIRED' }
        })
        const failed = await this.db.budgetDelivery.updateMany({
            where: { state: 'preparing', leaseUntil, attempts: { gte: maxAttempts } },
            data: { ...clear, state: 'failed', reason: 'LEASE_EXPIRED' }
        })
        if (unknown.count || failed.count)
            console.warn('[budget-alerts] recovered unknown', unknown.count, 'failed', failed.count)
    }

    available(now: Date) {
        return this.db.budgetDelivery.findMany({
            where: ready(now), take: 25, orderBy: [{ nextAt: 'asc' }, { id: 'asc' }],
            select: { id: true, nextAt: true }
        })
    }

    async claim(tx: Tx, id: number, now: Date) {
        const claim = crypto.randomUUID()
        const result = await tx.budgetDelivery.updateMany({
            where: { id, ...ready(now) },
            data: { state: 'preparing', claim, leaseUntil: lease(now), attempts: { increment: 1 } }
        })
        if (!result.count) return
        const row = await tx.budgetDelivery.findUniqueOrThrow({
            where: { id }, include: { subscription: { include: { project: { select: { title: true } } } } }
        })
        return { ...row, claim }
    }

    start(tx: Tx, owner: Owner, version: number, recipient: string, now: Date) {
        return tx.budgetDelivery.updateMany({
            where: { ...owner, leaseUntil: { gt: now }, subscription: {
                version, enabled: true, recipient, user: { telegramId: recipient }, project: { archivedAt: null }
            } },
            data: { state: 'sending', leaseUntil: lease(now) }
        })
    }

    retry(owner: Owner, nextAt: Date, reason: string) {
        return this.db.budgetDelivery.updateMany({
            where: owner, data: { state: 'pending', nextAt, reason, claim: null, leaseUntil: null }
        })
    }

    async finish(tx: Tx, owner: Owner, state: Terminal, reason: string | null, subscriptionId: number, version: number) {
        const result = await tx.budgetDelivery.updateMany({ where: owner, data: { ...clear, state, reason } })
        if (result.count && reason === 'BLOCKED') {
            await tx.budgetSubscription.updateMany({
                where: { id: subscriptionId, version, enabled: true },
                data: { enabled: false, version: { increment: 1 } }
            })
        }
        return result
    }
}

export type Claimed = NonNullable<Awaited<ReturnType<BudgetDeliveryRepository['claim']>>>
