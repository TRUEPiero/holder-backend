import type { DailyStatus, Prisma, PrismaClient } from '@prisma/client'
import { cleared } from './queue'

type Tx = Prisma.TransactionClient
type Owner = { id: number, claim: string | null, revision: number }
type Current = {
    id: number, revision: number, enabled: boolean, recipient: string,
    user: { telegramId: string }, project: { archivedAt: null }
}

export class DeliveryRepository {
    constructor(private readonly db: PrismaClient) {}

    finish(owner: Owner, phase: DailyStatus, status: DailyStatus, code: string | null, sentParts: number, attempts: number, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { ...owner, status: phase },
            data: { ...cleared, status, lastErrorCode: code, sentParts, attempts }
        })
    }

    retry(owner: Owner, phase: DailyStatus, nextAttemptAt: Date, attempts: number, code: string, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { ...owner, status: phase },
            data: { status: 'retry', claim: null, leaseUntil: null, nextAttemptAt, attempts, lastErrorCode: code }
        })
    }

    saveParts(owner: Owner, parts: string[], tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { ...owner, status: 'preparing' }, data: { parts, partCount: parts.length }
        })
    }

    start(owner: Owner, sentParts: number, current: Current, attempts: number, leaseUntil: Date, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { ...owner, status: 'preparing', sentParts, subscription: current },
            data: { status: 'sending', attempts, leaseUntil: leaseUntil }
        })
    }

    disable(current: Current, tx: Tx = this.db) {
        return tx.dailySubscription.updateMany({
            where: current, data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
        })
    }

    advance(owner: Owner, attempts: number, sentParts: number, leaseUntil: Date, tx: Tx = this.db) {
        return tx.dailyDelivery.updateMany({
            where: { ...owner, status: 'sending', attempts },
            data: { sentParts, status: 'preparing', leaseUntil: leaseUntil, attempts: 0 }
        })
    }
}
