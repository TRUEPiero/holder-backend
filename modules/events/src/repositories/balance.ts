import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient
type Claim = { id: number, attempts: number, state: string }

export class BalanceRepository {
    constructor(private readonly db: PrismaClient) {}

    owner(projectId: number, cashboxId: number, tx: Tx = this.db) {
        return tx.cashbox.findFirst({
            where: { id: cashboxId, projectId, archivedAt: null, project: { archivedAt: null } },
            select: { project: { select: { ownerId: true } } }
        })
    }

    claim(id: number, attempts: number, tx: Tx = this.db) {
        return tx.balanceEvent.updateManyAndReturn({
            where: { id, state: 'pending', nextAt: { lte: new Date() }, attempts: { lt: attempts } },
            data: { attempts: { increment: 1 }, nextAt: new Date(Date.now() + 120000) }
        })
    }

    retry(where: Claim, event: { attempts: number }, attempts: number, delay: number, tx: Tx = this.db) {
        return tx.balanceEvent.updateMany({ where, data: {
            state: event.attempts >= attempts ? 'failed' : 'pending',
            nextAt: new Date(Date.now() + delay * 1000)
        } })
    }

    complete(where: Claim, tx: Tx = this.db) {
        return tx.balanceEvent.updateMany({ where, data: { state: 'done' } })
    }

    expireKeys(now: Date, tx: Tx = this.db) {
        return tx.ledgerRequest.deleteMany({ where: { expiresAt: { lte: now } } })
    }

    failExpired(now: Date, attempts: number, tx: Tx = this.db) {
        return tx.balanceEvent.updateMany({
            where: { state: 'pending', attempts: { gte: attempts }, nextAt: { lte: now } },
            data: { state: 'failed' }
        })
    }

    due(now: Date, tx: Tx = this.db) {
        return tx.balanceEvent.findMany({
            where: { state: 'pending', nextAt: { lte: now } },
            orderBy: { nextAt: 'asc' }, take: 25, select: { id: true }
        })
    }
}
