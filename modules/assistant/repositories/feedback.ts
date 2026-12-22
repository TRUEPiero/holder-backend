import type { Prisma } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { conflict } from './commands'
import type { Tx } from './runs'

export class FeedbackRepository {
    async card(tx: Tx, profileId: number, id: string, now: Date) {
        const card = await tx.recommendation.findFirst({
            where: { profileId, id, expiresAt: { gt: now } }, include: { outcome: true }
        })
        if (!card) throw new NotFoundError('RECOMMENDATION')
        return card
    }

    async transition(tx: Tx, profileId: number, id: string, version: number, status: string,
        wakeAt: Date | null, now: Date) {
        const result = await tx.recommendation.updateMany({
            where: { id, profileId, version, expiresAt: { gt: now } },
            data: { status, wakeAt, version: { increment: 1 } }
        })
        if (!result.count) throw conflict()
        await tx.recommendationFeedback.create({ data: { cardId: id, version, action: status, createdAt: now } })
        if (status === 'hidden') await tx.recommendationOutcome.deleteMany({ where: { cardId: id } })
    }

    track(tx: Tx, data: Prisma.RecommendationOutcomeUncheckedCreateInput) {
        return tx.recommendationOutcome.create({ data })
    }

    async due(tx: Tx, profileId: number, now: Date) {
        await tx.recommendation.updateMany({
            where: { profileId, status: 'snoozed', wakeAt: { lte: now }, expiresAt: { gt: now } },
            data: { wakeAt: null, status: 'new', version: { increment: 1 } }
        })
        return tx.recommendationOutcome.findMany({
            where: { status: 'tracking', dueAt: { lte: now }, card: { profileId, expiresAt: { gt: now } } },
            include: { card: true }
        })
    }

    finish(tx: Tx, cardId: string, status: string, result: Prisma.InputJsonValue) {
        return tx.recommendationOutcome.updateMany({ where: { cardId, status: 'tracking' }, data: { status, result } })
    }
}
