import type { Transactions } from '../../../src/repositories/transactions'
import type { JobRepository } from './repositories/jobs'
import { positiveInt } from '@common/limits'
import type { EventHandler } from './interfaces'

const max = positiveInt('JOB_ATTEMPTS', 3, 20)
const lease = positiveInt('JOB_LEASE_SECONDS', 120)

export class JobService {
    constructor(private readonly repo: JobRepository, private readonly transactions: Transactions) {}

    // The row lock fences expired workers. Work and completion commit together.
    async runPeriod(job: string, period: Date, handler: EventHandler) {
        const [claim] = await this.repo.claim(job, period, lease, max)
        if (!claim) return
        const where = { job, period, attempts: claim.attempts, completedAt: null }
        try {
            await this.transactions.run(async tx => {
                const rows = await this.repo.lock(tx, job, period, claim)
                if (!Array.isArray(rows) || !rows.length) return
                await handler.execute(tx)
                await this.repo.complete(tx, where)
            })
        } catch (error) {
            const lastError = error instanceof TypeError ? 'TYPE_ERROR' : 'HANDLER_FAILED'
            await this.repo.fail(where, lastError)
            console.error('[cron]', job, claim.attempts, lastError)
        }
    }

    async pruneCompleted(now: Date) {
        const cutoff = new Date(+now - 90 * 86_400_000)
        return this.transactions.run(tx => this.repo.prune(tx, cutoff))
    }

    async retryDue(job: string, handler: EventHandler) {
        const due = await this.repo.due(job, max)
        for (const { period } of due) await this.runPeriod(job, period, handler)
    }
}
