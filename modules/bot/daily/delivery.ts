import type { DailyStatus } from '@prisma/client'
import { GrammyError } from 'grammy'
import db from '@common/prisma'
import { AppError } from '@common/errors'
import { positiveInt } from '@common/limits'
import { container } from '../../containers'
import { BotService } from '../services/bot.service'
import { formatReport } from './format'
import { available, claimDelivery, cleared, lease, recover, schedule, startPlanner } from './queue'
import { recipientFor, snapshot } from './snapshot'

const maxAttempts = positiveInt('JOB_ATTEMPTS', 3, 20)
type Send = (recipient: string, text: string) => Promise<void>
const telegram: Send = (recipient, text) => BotService.getInstance().sendDaily(recipient, text)

export async function deliver(id: number, send: Send, clock = () => new Date()) {
    const row = await claimDelivery(id, clock())
    if (!row) return
    const { subscription: sub, revision, claim, expiresAt } = row
    const owner = { id, claim, revision }
    const current = { id: sub.id, revision, enabled: true, recipient: sub.recipient,
        user: { telegramId: sub.recipient }, project: { archivedAt: null } }
    let attempts = row.attempts
    let sentParts = row.sentParts
    let phase: 'preparing' | 'sending' = 'preparing'

    async function finish(status: DailyStatus, code: string | null = null) {
        const result = await db.dailyDelivery.updateMany({
            where: { ...owner, status: phase },
            data: { ...cleared, status, lastErrorCode: code, sentParts, attempts }
        })
        if (result.count) console.info('[daily]', id, status, attempts, code)
    }

    async function retry(code: string, wait = 0) {
        const delay = Math.max(wait, 30 * 2 ** (attempts - 1))
        const nextAttemptAt = new Date(+clock() + delay * 1000)
        if (attempts >= maxAttempts || nextAttemptAt >= expiresAt) return finish('failed', code)
        await db.dailyDelivery.updateMany({
            where: { ...owner, status: phase },
            data: { status: 'retry', claim: null, leaseUntil: null, nextAttemptAt, attempts, lastErrorCode: code }
        })
        console.info('[daily]', id, 'retry', attempts, code)
    }

    try {
        if (!sub.enabled || sub.revision !== revision) return finish('skipped', 'CHANGED')
        let parts = row.parts
        if (!parts.length) {
            parts = formatReport(await snapshot(sub, clock()))
            const saved = await db.dailyDelivery.updateMany({
                where: { ...owner, status: 'preparing' }, data: { parts, partCount: parts.length }
            })
            if (!saved.count) return
        }
        // Parts are strictly sequential. The prefix [0, sentParts) is already acknowledged.
        while (sentParts < parts.length) {
            const actor = await recipientFor(sub)
            await container.projectService.authorize(sub.projectId, actor, ['project:read','cashbox:read','transaction:read'])
            const now = clock()
            if (now >= expiresAt) return finish('skipped', 'DAY_ENDED')
            attempts++
            const started = await db.dailyDelivery.updateMany({
                where: { ...owner, status: 'preparing', sentParts, subscription: current },
                data: { status: 'sending', attempts, leaseUntil: lease(now) }
            })
            if (!started.count) return finish('skipped', 'CHANGED')
            phase = 'sending'
            try {
                await send(sub.recipient, parts[sentParts])
            } catch (error) {
                if (!(error instanceof GrammyError)) return finish('unknown', 'TRANSPORT')
                if (error.error_code === 429) return retry('RATE_LIMIT', error.parameters.retry_after)
                if (error.error_code === 403) {
                    await db.dailySubscription.updateMany({
                        where: current, data: { enabled: false, nextRunAt: null, revision: { increment: 1 } }
                    })
                    return finish('skipped', 'BLOCKED')
                }
                return error.error_code >= 500 ? finish('unknown', 'UPSTREAM') : finish('failed', 'REJECTED')
            }
            sentParts++
            if (sentParts === parts.length) return finish('sent')
            const advanced = await db.dailyDelivery.updateMany({
                where: { ...owner, status: 'sending', attempts },
                data: { sentParts, status: 'preparing', leaseUntil: lease(clock()), attempts: 0 }
            })
            if (!advanced.count) return
            phase = 'preparing'
            attempts = 0
        }
    } catch (error) {
        if (phase === 'sending') return finish('unknown', 'RESULT_LOST')
        if (error instanceof AppError && [403,404].includes(error.status)) return finish('skipped', 'ACCESS')
        attempts++
        return retry('PREPARE')
    }
}

export function startDailyWorker(send: Send = telegram) {
    const planner = startPlanner()
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
        try {
            const now = new Date()
            await recover(now)
            const due = await available(now)
            if (due.length) console.info('[daily] due', due.length, 'lagMs', +now - +due[0].nextAttemptAt)
            for (const { id } of due) {
                if (stopped) return
                await deliver(id, send)
            }
        } catch { console.warn('[daily] POLL_FAILED') }
        if (!stopped) timer = setTimeout(() => { active = poll() }, 5000).unref()
    }
    const initial = schedule(new Date()).catch(() => console.warn('[daily] PLAN_FAILED'))
    let active = initial.then(() => {
        if (!stopped) return poll()
    })
    return async () => {
        stopped = true
        planner.stop()
        clearTimeout(timer)
        await active
    }
}
