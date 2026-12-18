import { cron } from 'bun'
import type { Prisma } from '@prisma/client'
import db from '@common/prisma'
import { positiveInt } from '@common/limits'
import { runPeriod, retryDue } from '../../events/src/jobs'
import { calendar } from './calendar'

const job = 'daily-financial-summary'
const leaseMs = positiveInt('JOB_LEASE_SECONDS', 120) * 1000
const batch = 50

export async function plan(tx: Prisma.TransactionClient, now: Date) {
    const due = await tx.dailySubscription.findMany({
        where: { enabled: true, nextRunAt: { lte: now } },
        orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: batch
    })
    for (const sub of due) {
        const { id, revision, localTime, nextRunAt } = sub
        const local = calendar(sub.zone)
        const moved = await tx.dailySubscription.updateMany({
            where: { id, revision, nextRunAt, enabled: true },
            data: { nextRunAt: local.next(now, localTime) }
        })
        if (!moved.count || local.today(now, localTime) > now) continue
        // Catch up only today's run. Zone and revision never create another key for the same date.
        const { reportDate, expiresAt } = local.window(now)
        await tx.dailyDelivery.createMany({
            data: [{ subscriptionId: id, revision, reportDate, expiresAt, nextAttemptAt: local.today(now, localTime) }],
            skipDuplicates: true
        })
    }
}

export async function schedule(now: Date) {
    const handler = { execute: (tx: Prisma.TransactionClient) => plan(tx, now) }
    await runPeriod(job, new Date(Math.floor(+now / 60000) * 60000), handler)
    await retryDue(job, handler)
}

export function startPlanner() {
    return cron('* * * * *', () => schedule(new Date()).catch(() => console.warn('[daily] PLAN_FAILED')))
}

export function lease(now: Date) {
    return new Date(+now + leaseMs)
}

function ready(now: Date): Prisma.DailyDeliveryWhereInput {
    return {
        expiresAt: { gt: now },
        OR: [
            { status: { in: ['pending','retry'] }, nextAttemptAt: { lte: now } },
            { status: 'preparing', leaseUntil: { lte: now } }
        ]
    }
}

export function available(now: Date) {
    return db.dailyDelivery.findMany({
        where: ready(now), orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
        take: batch, select: { id: true, nextAttemptAt: true }
    })
}

export async function claimDelivery(id: number, now: Date) {
    const claim = crypto.randomUUID()
    const changed = await db.dailyDelivery.updateMany({
        where: { id, ...ready(now) },
        data: { status: 'preparing', claim, leaseUntil: lease(now) }
    })
    if (!changed.count) return null
    return db.dailyDelivery.findFirst({ where: { id, claim }, include: { subscription: true } })
}

export const cleared = { parts: [], claim: null, leaseUntil: null }

export async function recover(now: Date) {
    const unknown = await db.dailyDelivery.updateMany({
        where: { status: 'sending', leaseUntil: { lte: now } },
        data: { ...cleared, status: 'unknown', lastErrorCode: 'LEASE_EXPIRED' }
    })
    const skipped = await db.dailyDelivery.updateMany({
        where: { status: { in: ['pending','retry','preparing'] }, expiresAt: { lte: now } },
        data: { ...cleared, status: 'skipped', lastErrorCode: 'DAY_ENDED' }
    })
    if (unknown.count || skipped.count) console.info('[daily] recovery', { unknown: unknown.count, skipped: skipped.count })
}
