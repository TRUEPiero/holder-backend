import type { SubscriptionRepository } from './repositories/subscription'
import type { Transactions } from '../../../src/repositories/transactions'
import type { SummaryAccess } from '../../project/src/modules/project/summary/access'
import { AppError } from '@common/errors'
import { calendar, validSchedule } from './calendar'

type Schedule = { projectId: number, revision: number, time: string, zone: string }

export class Subscriptions {
    constructor(private readonly repo: SubscriptionRepository, private readonly transactions: Transactions,
        private readonly access: SummaryAccess) {}

    settings(userId: number, projectId: number, change?: {
        enabled: boolean, version: number, localTime?: string, zone?: string
    }) {
        const conflict = () => new AppError('VERSION_CONFLICT', 409)
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, { getId: () => userId }, { projectId })
            const recipient = await this.repo.recipient(tx, userId)
            const current = await this.repo.get(userId, projectId, tx)
            if (change) {
                if (change.version !== (current?.revision ?? 0)) throw conflict()
                if (change.enabled) {
                    const { localTime, zone, version } = change
                    if (!localTime || !zone || !validSchedule(localTime, zone)) throw new AppError('INVALID_SCHEDULE', 422)
                    if (!recipient) throw new AppError('TELEGRAM_NOT_LINKED', 409)
                    if (!await this.persist(userId, recipient, { projectId, revision: version, time: localTime, zone }, tx))
                        throw conflict()
                } else if (current?.enabled && !(await this.repo.disable(userId, projectId, change.version, tx)).count) {
                    throw conflict()
                }
            }
            const sub = change ? await this.repo.get(userId, projectId, tx) : current
            return { data: {
                version: sub?.revision ?? 0, enabled: sub?.enabled ?? false, telegramLinked: !!recipient,
                localTime: sub?.localTime ?? '08:00', zone: sub?.zone ?? 'UTC'
            } }
        })
    }

    get(userId: number, projectId: number) {
        return this.repo.get(userId, projectId)
    }

    async disable(userId: number, projectId: number, revision?: number) {
        const result = await this.repo.disable(userId, projectId, revision)
        return result.count === 1
    }

    async save(userId: number, recipient: string, draft: Schedule) {
        return this.transactions.serializable(() => new AppError('VERSION_CONFLICT', 409), async tx => {
            await this.access.authorize(tx, { getId: () => userId }, { projectId: draft.projectId })
            if (await this.repo.recipient(tx, userId) !== recipient) return false
            return this.persist(userId, recipient, draft, tx)
        })
    }

    private async persist(userId: number, recipient: string, draft: Schedule, tx: import('@prisma/client').Prisma.TransactionClient) {
        if (!validSchedule(draft.time, draft.zone)) return false
        const { projectId, revision, time: localTime, zone } = draft
        const data = { enabled: true, recipient, localTime, zone, nextRunAt: calendar(zone).next(new Date(), localTime) }
        const result = revision
            ? await this.repo.update(userId, projectId, revision, recipient, data, tx)
            : await this.repo.create(userId, projectId, data, tx)
        return result.count === 1
    }
}
