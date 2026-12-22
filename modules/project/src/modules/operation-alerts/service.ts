import type { PrismaTxClient } from '@shared-types/index'
import { AppError } from '@common/errors'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { SubscriptionRepository } from '../../../../bot/daily/repositories/subscription'
import { ProjectPolicy } from '../../policies/project.policy'
import type { SummaryAccess } from '../project/summary/access'
import type { OperationRepository } from './repository'

export class OperationAlerts {
    constructor(private readonly repo: OperationRepository, private readonly transactions: Transactions,
        private readonly access: SummaryAccess, private readonly bindings: SubscriptionRepository) {}

    settings(userId: number, projectId: number, change?: { version: number, enabled: boolean }) {
        const conflict = () => new AppError('VERSION_CONFLICT', 409)
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, { getId: () => userId }, { projectId })
            const recipient = await this.bindings.recipient(tx, userId)
            let sub = await this.repo.get(tx, userId, projectId)
            if (change) {
                if (change.version !== (sub?.revision ?? 0)) throw conflict()
                if (change.enabled && !recipient) throw new AppError('TELEGRAM_NOT_LINKED', 409)
                if (change.enabled || sub?.enabled) {
                    const result = await this.repo.save(tx, userId, projectId, change.version, change.enabled ? recipient : null)
                    if (!result.count) throw conflict()
                    sub = await this.repo.get(tx, userId, projectId)
                }
            }
            return { data: {
                version: sub?.revision ?? 0, telegramLinked: !!recipient,
                channels: ['telegram' as const], supportedEvents: ['posted' as const],
                subscriptions: sub?.enabled ? [{ channel: 'telegram', event: 'posted' } as const] : []
            } }
        })
    }

    async posted(tx: PrismaTxClient, projectId: number, transferId: number) {
        const project = await this.repo.audience(tx, projectId)
        const members = new Map(project.members.map(({ userId, role }) => [userId, {
            userId, role: { name: role.name, permissions: role.permissions.map(({ permission }) =>
                permission.entity + ':' + permission.setting) }
        }]))
        const expiresAt = new Date(Date.now() + 86400000)
        const deliveries = project.operationSubscriptions.filter(sub => {
            const member = members.get(sub.userId)
            const access = { getOwner: () => project.ownerId, getMembers: () => member ? [member] : [] }
            return sub.recipient && sub.recipient === sub.user.telegramId &&
                ProjectPolicy.can(access, { getId: () => sub.userId }, ['project:read','cashbox:read','transaction:read'], 'all')
        }).map(sub => ({ subscriptionId: sub.id, revision: sub.revision, transferId, expiresAt }))
        if (deliveries.length) await this.repo.enqueue(tx, deliveries)
    }
}
