import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient
type Claim = { job: string, period: Date, attempts: number, completedAt: null }

export class JobRepository {
    constructor(private readonly db: PrismaClient) {}

    claim(job: string, period: Date, lease: number, max: number, tx: Tx = this.db) {
        return tx.$queryRaw<{ attempts: number }[]>`
            INSERT INTO job_run (job, period, "leaseUntil")
            VALUES (${job}, ${period}, now() + ${lease} * interval '1 second')
            ON CONFLICT (job, period) DO UPDATE SET attempts = job_run.attempts + 1,
                "leaseUntil" = excluded."leaseUntil"
            WHERE job_run."completedAt" IS NULL AND job_run."leaseUntil" <= now() AND job_run.attempts < ${max}
            RETURNING attempts`
    }

    lock(tx: Tx, job: string, period: Date, claim: { attempts: number }) {
        return tx.$queryRaw`
            SELECT 1 FROM job_run WHERE job=${job} AND period=${period}
                AND attempts=${claim.attempts} AND "completedAt" IS NULL FOR UPDATE`
    }

    complete(tx: Tx, where: Claim) {
        return tx.jobRun.updateMany({ where, data: { completedAt: new Date(), lastError: null } })
    }

    fail(where: Claim, lastError: string, tx: Tx = this.db) {
        return tx.jobRun.updateMany({ where, data: { lastError } })
    }

    due(job: string, max: number, tx: Tx = this.db) {
        return tx.jobRun.findMany({
            where: { job, completedAt: null, attempts: { lt: max }, leaseUntil: { lte: new Date() } },
            orderBy: { period: 'asc' }, take: 10
        })
    }
}
