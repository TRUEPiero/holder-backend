import type { Transactions } from '../../../src/repositories/transactions'
import { cron } from 'bun'
import type { Prisma } from '@prisma/client'
import type { JobService } from '../../events/src/job-service'
import type { QueueRepository } from './repositories/queue'
import { calendar } from './calendar'

const job = 'daily-financial-summary'

export class DailyQueue {
    constructor(
        private readonly repo: QueueRepository,
        private readonly jobs: JobService,
        private readonly transactions: Transactions
    ) {}

    async plan(tx: Prisma.TransactionClient, now: Date) {
        const due = await this.repo.due(tx, now)
        const oldest = due[0]?.nextRunAt
        if (oldest) console.info('[daily] planning', due.length, 'lagMs', +now - +oldest)
        for (const sub of due) {
            const { id, revision, localTime, nextRunAt } = sub
            const local = calendar(sub.zone)
            const moved = await this.repo.advance(tx, id, revision, nextRunAt, local.next(now, localTime))
            if (!moved.count || local.today(now, localTime) > now) continue
            // Catch up only today's run. Zone and revision never create another key for the same date.
            const { reportDate, expiresAt } = local.window(now)
            await this.repo.enqueue(tx, id, revision, reportDate, expiresAt, local.today(now, localTime))
        }
        return due.length
    }

    async schedule(now: Date) {
        let count = 0
        const handler = { execute: async (tx: Prisma.TransactionClient) => {
            count = await this.plan(tx, now)
        } }
        await this.jobs.runPeriod(job, new Date(Math.floor(+now / 60000) * 60000), handler)
        await this.jobs.retryDue(job, handler)
        // Each commit advances nextRunAt. A restart can pick up the remainder.
        for (let batch = 1; count > 0 && batch < 12; batch++) {
            count = await this.transactions.run(tx => this.plan(tx, now))
        }
    }

    startPlanner() {
        return cron('* * * * *', () => this.schedule(new Date()).catch(() => console.warn('[daily] PLAN_FAILED')))
    }

    available(now: Date) {
        return this.repo.available(now)
    }

    async claimDelivery(id: number, now: Date) {
        const claim = crypto.randomUUID()
        const changed = await this.repo.claim(id, now, claim)
        if (!changed.count) return null
        return this.repo.claimed(id, claim)
    }

    async recover(now: Date) {
        const unknown = await this.repo.expireSending(now)
        const skipped = await this.repo.expireQueued(now)
        if (unknown.count || skipped.count) console.info('[daily] recovery', { unknown: unknown.count, skipped: skipped.count })
    }
}
