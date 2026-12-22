import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient
type ScheduleData = { enabled: boolean, recipient: string, localTime: string, zone: string, nextRunAt: Date }

export class SubscriptionRepository {
    constructor(private readonly db: PrismaClient) {}

    async recipient(tx: Tx, userId: number) {
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { telegramId: true } })
        return user.telegramId
    }

    get(userId: number, projectId: number, tx: Tx = this.db) {
        return tx.dailySubscription.findUnique({ where: { userId_projectId: { userId, projectId } } })
    }

    disable(userId: number, projectId: number, revision: number | undefined, tx: Tx = this.db) {
        return tx.dailySubscription.updateMany({
            where: { userId, projectId, ...(revision === undefined ? {} : { revision }), enabled: true },
            data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
        })
    }

    update(userId: number, projectId: number, revision: number, recipient: string, data: ScheduleData, tx: Tx = this.db) {
        return tx.dailySubscription.updateMany({
            where: { userId, projectId, revision, user: { telegramId: recipient } },
            data: { ...data, revision: { increment: 1 } }
        })
    }

    create(userId: number, projectId: number, data: ScheduleData, tx: Tx = this.db) {
        return tx.dailySubscription.createMany({ data: [{ userId, projectId, ...data }], skipDuplicates: true })
    }
}
