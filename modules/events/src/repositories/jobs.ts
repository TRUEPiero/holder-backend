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

    async prune(tx: Tx, cutoff: Date) {
        const expired = { completedAt: { lt: cutoff }, period: { lt: cutoff } }
        const oldest = await tx.jobRun.findFirst({
            where: expired, orderBy: { completedAt: 'asc' }, select: { job: true }
        })
        if (!oldest) return 0
        // Prisma's schema diff does not detect missing PostgreSQL triggers.
        const guards = await tx.$queryRaw<{ enabled: boolean }[]>`
            SELECT tgenabled IN ('O', 'A') AS enabled FROM pg_trigger
            WHERE tgrelid = 'job_run'::regclass AND tgname = 'job_period_guard'`
        if (!guards[0]?.enabled) throw new Error('Missing job retention guard')

        const { job } = oldest
        const rows = await tx.jobRun.findMany({
            where: { job, ...expired }, select: { period: true },
            orderBy: [{ completedAt: 'asc' }, { period: 'asc' }], take: 1000
        })
        if (!rows.length) return 0
        const periods = rows.map(row => row.period)
        const through = new Date(Math.max(...periods.map(Number)))
        await tx.jobRetention.createMany({ data: [{ job }], skipDuplicates: true })
        await tx.jobRetention.updateMany({
            where: { job, OR: [{ through: null }, { through: { lt: through } }] },
            data: { through }
        })
        const result = await tx.jobRun.deleteMany({
            where: { job, completedAt: expired.completedAt, period: { in: periods } }
        })
        return result.count
    }

    due(job: string, max: number, tx: Tx = this.db) {
        return tx.jobRun.findMany({
            where: { job, completedAt: null, attempts: { lt: max }, leaseUntil: { lte: new Date() } },
            orderBy: { period: 'asc' }, take: 10
        })
    }
}
