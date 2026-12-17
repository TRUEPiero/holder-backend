import db from '@common/prisma'
import { positiveInt } from '@common/limits'
import type { EventHandler } from './interfaces'

const max = positiveInt('JOB_ATTEMPTS', 3, 20)
const lease = positiveInt('JOB_LEASE_SECONDS', 120)

// The row lock fences expired workers. Work and completion commit together.
export async function runPeriod(job: string, period: Date, handler: EventHandler) {
    const [claim] = await db.$queryRaw<{ attempts: number }[]>`
        INSERT INTO job_run (job, period, "leaseUntil")
        VALUES (${job}, ${period}, now() + ${lease} * interval '1 second')
        ON CONFLICT (job, period) DO UPDATE SET attempts = job_run.attempts + 1,
            "leaseUntil" = excluded."leaseUntil"
        WHERE job_run."completedAt" IS NULL AND job_run."leaseUntil" <= now() AND job_run.attempts < ${max}
        RETURNING attempts`
    if (!claim) return
    const where = { job, period, attempts: claim.attempts, completedAt: null }
    try {
        await db.$transaction(async tx => {
            const rows = await tx.$queryRaw`
                SELECT 1 FROM job_run WHERE job=${job} AND period=${period}
                    AND attempts=${claim.attempts} AND "completedAt" IS NULL FOR UPDATE`
            if (!Array.isArray(rows) || !rows.length) return
            await handler.execute(tx)
            await tx.jobRun.updateMany({ where, data: { completedAt: new Date(), lastError: null } })
        })
    } catch (error) {
        const lastError = error instanceof TypeError ? 'TYPE_ERROR' : 'HANDLER_FAILED'
        await db.jobRun.updateMany({ where, data: { lastError } })
        console.error('[cron]', job, claim.attempts, lastError)
    }
}

export async function retryDue(job: string, handler: EventHandler) {
    const due = await db.jobRun.findMany({
        where: { job, completedAt: null, attempts: { lt: max }, leaseUntil: { lte: new Date() } },
        orderBy: { period: 'asc' }, take: 10
    })
    for (const { period } of due) await runPeriod(job, period, handler)
}
