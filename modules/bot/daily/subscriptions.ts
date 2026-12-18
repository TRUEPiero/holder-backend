import type { SubscriptionRepository } from './repositories/subscription'
import { calendar } from './calendar'

type Schedule = { projectId: number, revision: number, time: string, zone: string }

export class Subscriptions {
    constructor(private readonly repo: SubscriptionRepository) {}

    get(userId: number, projectId: number) {
        return this.repo.get(userId, projectId)
    }

    async disable(userId: number, projectId: number, revision?: number) {
        const result = await this.repo.disable(userId, projectId, revision)
        return result.count === 1
    }

    async save(userId: number, recipient: string, draft: Schedule) {
        const { projectId, revision, time: localTime, zone } = draft
        const data = { enabled: true, recipient, localTime, zone, nextRunAt: calendar(zone).next(new Date(), localTime) }
        const result = revision
            ? await this.repo.update(userId, projectId, revision, recipient, data)
            : await this.repo.create(userId, projectId, data)
        return result.count === 1
    }
}
