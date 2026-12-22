import type { Prisma } from '@prisma/client'

import { revokeChannel } from '../../../../../assistant/repository'

type Tx = Prisma.TransactionClient

export class IdentityRepository {
    register(tx: Tx, email: string, name: string, hash: string) {
        return tx.user.create({ data: { email, name, password: hash } })
    }

    bind(tx: Tx, id: number, sessionVersion: number, telegramId: string, username?: string) {
        return tx.user.updateMany({
            where: { id, sessionVersion },
            data: { telegramId, telegram: username ?? null }
        })
    }

    async disablePreviousRecipient(tx: Tx, id: number, telegramId: string) {
        await tx.operationSubscription.updateMany({
            where: { userId: id, recipient: { not: telegramId }, enabled: true },
            data: { enabled: false, recipient: null, revision: { increment: 1 } }
        })
        await tx.assistantProjectPreference.updateMany({
            where: { userId: id, recipient: { not: telegramId } },
            data: revokeChannel
        })
        await tx.budgetConsent.updateMany({
            where: { userId: id, recipient: { not: telegramId }, enabled: true },
            data: { enabled: false, version: { increment: 1 } }
        })
        await tx.budgetSubscription.updateMany({
            where: { userId: id, recipient: { not: telegramId }, enabled: true },
            data: { enabled: false, version: { increment: 1 } }
        })
        return tx.dailySubscription.updateMany({
            where: { userId: id, recipient: { not: telegramId }, enabled: true },
            data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
        })
    }

    unlink(tx: Tx, id: number, sessionVersion: number) {
        return tx.user.updateMany({
            where: { id, sessionVersion },
            data: { telegramId: null, telegram: null }
        })
    }

    reset(tx: Tx, email: string, sessionVersion: number, hash: string) {
        return tx.user.updateMany({
            where: { email, sessionVersion },
            data: { password: hash, sessionVersion: { increment: 1 }, telegramId: null, telegram: null }
        })
    }

    async disableSubscriptions(tx: Tx, email: string) {
        await tx.operationSubscription.updateMany({
            where: { user: { email }, enabled: true },
            data: { enabled: false, recipient: null, revision: { increment: 1 } }
        })
        await tx.assistantProjectPreference.updateMany({
            where: { user: { email }, enabled: true },
            data: revokeChannel
        })
        await tx.budgetConsent.updateMany({
            where: { user: { email }, enabled: true }, data: { enabled: false, version: { increment: 1 } }
        })
        await tx.budgetSubscription.updateMany({
            where: { user: { email }, enabled: true },
            data: { enabled: false, version: { increment: 1 } }
        })
        return tx.dailySubscription.updateMany({
            where: { user: { email }, enabled: true },
            data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
        })
    }
}
