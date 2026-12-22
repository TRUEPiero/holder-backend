import type { AssistantDelivery } from '@prisma/client'
import { revokeChannel } from '../repository'
import type { Tx } from './runs'
import { lifetime } from './runs'
import { day } from '../periods'

export class DeliveryRepository {
    async enqueue(tx: Tx, profileId: number, revision: number, event: string, priority: number, at: Date) {
        return tx.assistantDelivery.createMany({ skipDuplicates: true, data: [{
            profileId, revision, event, priority, nextAt: at, expiresAt: new Date(+at + day)
        }] })
    }

    async cleanup(tx: Tx, now: Date) {
        await tx.assistantDelivery.updateMany({
            where: { state: 'sending', leaseUntil: { lte: now } }, data: { state: 'unknown' }
        })
        await tx.assistantDelivery.updateMany({
            where: { state: { in: ['pending', 'preparing', 'retry'] }, expiresAt: { lte: now } },
            data: { state: 'skipped' }
        })
        await tx.assistantDelivery.deleteMany({ where: { createdAt: { lte: new Date(+now - lifetime) } } })
        await tx.assistantQuota.deleteMany({ where: { windowEnd: { lte: now } } })
    }

    async claim(tx: Tx, now: Date, profileId?: number) {
        const where = {
            profileId, expiresAt: { gt: now }, nextAt: { lte: now },
            OR: [{ state: { in: ['pending', 'retry'] } }, { state: 'preparing', leaseUntil: { lte: now } }]
        }
        const row = await tx.assistantDelivery.findFirst({
            where, orderBy: [{ priority: 'asc' }, { nextAt: 'asc' }, { id: 'asc' }]
        })
        if (!row) return null
        const data = { state: 'preparing', claim: crypto.randomUUID(), leaseUntil: new Date(+now + 60000) }
        const result = await tx.assistantDelivery.updateMany({ where: { ...where, id: row.id }, data })
        return result.count ? { ...row, ...data } : null
    }

    profile(tx: Tx, id: number) {
        return tx.assistantProjectPreference.findUnique({
            where: { id }, include: { user: { select: { telegramId: true } }, project: { select: { title: true } } }
        })
    }

    results(tx: Tx, profileId: number, now: Date) {
        return tx.recommendationOutcome.findMany({
            where: { card: { profileId, expiresAt: { gt: now } }, status: 'evaluated',
                dueAt: { gt: new Date(+now - 7 * day), lte: now } },
            select: { result: true }, orderBy: { dueAt: 'desc' }, take: 3
        })
    }

    async blocked(tx: Tx, userId: number, projectId: number, budgetId: number, category: boolean, start: Date) {
        const budget = category ? { categoryBudgetId: budgetId } : { cashboxBudgetId: budgetId }
        return !!await tx.budgetDelivery.findFirst({
            where: { subscription: { userId, projectId, ...budget }, createdAt: { gte: start },
                state: { in: ['pending', 'preparing', 'sending', 'sent', 'unknown'] } }, select: { id: true }
        })
    }

    async reserve(tx: Tx, userId: number, deliveryId: string, limit: number, now: Date, from: Date, to: Date) {
        if (!limit) return false
        const active = await tx.assistantQuota.findMany({ where: { userId, windowEnd: { gt: now } } })
        if (active.some(slot => slot.deliveryId === deliveryId)) return true
        if (active.length >= limit) return false
        const windowStart = active[0]?.windowStart ?? from
        const windowEnd = active[0]?.windowEnd ?? to
        await tx.assistantQuota.create({ data: { userId, windowStart, windowEnd, deliveryId, slot: active.length + 1 } })
        return true
    }

    async change(tx: Tx, row: AssistantDelivery, state: string, now: Date, nextAt = now) {
        const sending = state === 'sending'
        const result = await tx.assistantDelivery.updateMany({
            where: { id: row.id, claim: row.claim, state: row.state, leaseUntil: { gt: now } },
            data: {
                state, nextAt, leaseUntil: sending ? new Date(+now + 30000) : null,
                ...(sending && { attempts: { increment: 1 } })
            }
        })
        return result.count === 1
    }

    disable(tx: Tx, row: AssistantDelivery) {
        return tx.assistantProjectPreference.updateMany({
            where: { id: row.profileId, revision: row.revision }, data: revokeChannel
        })
    }
}
