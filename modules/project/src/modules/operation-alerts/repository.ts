import type { Prisma, PrismaClient, OperationStatus } from '@prisma/client'

type Tx = import('@shared-types/index').PrismaTxClient
const leg = { select: { amount: true, createdAt: true, cashbox: { select: { title: true, projectId: true } } } }

export class OperationRepository {
    constructor(private readonly db: PrismaClient) {}

    get(tx: Tx, userId: number, projectId: number) {
        return tx.operationSubscription.findUnique({ where: { userId_projectId: { userId, projectId } } })
    }

    save(tx: Tx, userId: number, projectId: number, revision: number, recipient: string | null) {
        const data = { enabled: !!recipient, recipient }
        if (!revision) return tx.operationSubscription.createMany({
            data: [{ ...data, userId, projectId }], skipDuplicates: true
        })
        return tx.operationSubscription.updateMany({
            where: { userId, projectId, revision }, data: { ...data, revision: { increment: 1 } }
        })
    }

    audience(tx: Tx, projectId: number) {
        return tx.project.findFirstOrThrow({
            where: { id: projectId, archivedAt: null },
            select: {
                ownerId: true,
                operationSubscriptions: { where: { enabled: true }, select: {
                    id: true, revision: true, userId: true, recipient: true, user: { select: { telegramId: true } }
                } },
                members: {
                    where: { isDeleted: false, user: { operationSubscriptions: { some: { projectId, enabled: true } } } },
                    select: { userId: true, role: { select: {
                        name: true, permissions: { select: { permission: true } }
                    } } }
                }
            }
        })
    }

    enqueue(tx: Tx, data: Prisma.OperationDeliveryCreateManyInput[]) {
        return tx.operationDelivery.createMany({ data })
    }

    async ready(now: Date) {
        for (const status of ['sending','claimed'] as const) {
            await this.db.operationDelivery.updateMany({
                where: { status, leaseUntil: { lte: now } },
                data: { status: status === 'sending' ? 'uncertain' : 'pending', claim: null, leaseUntil: null }
            })
        }
        return this.db.operationDelivery.findMany({
            where: { status: 'pending', nextAttemptAt: { lte: now } },
            orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }], select: { id: true }, take: 25
        })
    }

    claim(id: number, claim: string, now: Date) {
        return this.db.operationDelivery.updateMany({
            where: { id, status: 'pending', nextAttemptAt: { lte: now } },
            data: { status: 'claimed', claim, leaseUntil: new Date(+now + 60000) }
        })
    }

    load(tx: Tx, id: number, claim: string) {
        return tx.operationDelivery.findFirst({
            where: { id, claim, status: 'claimed' },
            include: {
                subscription: { include: {
                    user: { select: { telegramId: true } },
                    project: { select: { title: true, archivedAt: true } }
                } },
                transfer: { select: { expense: leg, income: leg } }
            }
        })
    }

    sending(tx: Tx, id: number, claim: string, now: Date) {
        return tx.operationDelivery.updateMany({
            where: { id, claim, status: 'claimed', leaseUntil: { gt: now }, expiresAt: { gt: now }, attempts: { lt: 5 } },
            data: { status: 'sending', attempts: { increment: 1 }, leaseUntil: new Date(+now + 60000) }
        })
    }

    finish(id: number, claim: string, status: OperationStatus, lastErrorCode: string | null, nextAttemptAt?: Date) {
        return this.db.operationDelivery.updateMany({
            where: { id, claim, status: { in: ['claimed', 'sending'] } },
            data: { status, lastErrorCode, nextAttemptAt, claim: null, leaseUntil: null }
        })
    }

    metrics() {
        return this.db.operationDelivery.groupBy({
            by: ['status'], _count: true, _min: { createdAt: true }, _sum: { attempts: true }
        })
    }
}
