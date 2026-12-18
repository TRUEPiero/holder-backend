import type { Prisma, PrismaClient } from '@prisma/client'
import { lease } from '../timing'

type Tx = Prisma.TransactionClient

const batch = 50
export const cleared = { parts: [], claim: null, leaseUntil: null }

function ready(now: Date): Prisma.DailyDeliveryWhereInput {
    return {
        expiresAt: { gt: now },
        OR: [
            { status: { in: ['pending','retry'] }, nextAttemptAt: { lte: now } },
            { status: 'preparing', leaseUntil: { lte: now } }
        ]
    }
}

export class QueueRepository {
    constructor(private readonly db: PrismaClient) {}

    due(tx: Tx, now: Date) {
        return tx.dailySubscription.findMany({
            where: { enabled: true, nextRunAt: { lte: now } },
            orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: batch
        })
    }

    advance(tx: Tx, id: number, revision: number, nextRunAt: Date | null, next: Date) {
        return tx.dailySubscription.updateMany({
            where: { id, revision, nextRunAt, enabled: true },
            data: { nextRunAt: next }
        })
    }

    enqueue(tx: Tx, id: number, revision: number, reportDate: Date, expiresAt: Date, nextAttemptAt: Date) {
        return tx.dailyDelivery.createMany({
            data: [{ subscriptionId: id, revision, reportDate, expiresAt, nextAttemptAt }],
            skipDuplicates: true
        })
    }

    available(now: Date, tx: Tx = this.db) {
        return tx.dailyDelivery.findMany({
            where: ready(now), orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
            take: batch, select: { id: true, nextAttemptAt: true }
        })
    }

    claim(id: number, now: Date, claim: string, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { id, ...ready(now) },
            data: { status: 'preparing', claim, leaseUntil: lease(now) }
        })
    }

    claimed(id: number, claim: string, tx: Tx = this.db) {
        return tx.dailyDelivery.findFirst({ where: { id, claim }, include: { subscription: true } })
    }

    expireSending(now: Date, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { status: 'sending', leaseUntil: { lte: now } },
            data: { ...cleared, status: 'unknown', lastErrorCode: 'LEASE_EXPIRED' }
        })
    }

    expireQueued(now: Date, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { status: { in: ['pending','retry','preparing'] }, expiresAt: { lte: now } },
            data: { ...cleared, status: 'skipped', lastErrorCode: 'DAY_ENDED' }
        })
    }
}
