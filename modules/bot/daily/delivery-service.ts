import type { DailyStatus } from '@prisma/client'
import { GrammyError } from 'grammy'
import { AppError } from '@common/errors'
import { positiveInt } from '@common/limits'
import type { DeliveryRepository } from './repositories/delivery'
import type { SnapshotService } from './snapshot-service'
import type { ProjectService } from '../../project/src/modules/project/services'
import type { DailyQueue } from './queue-service'
import { formatReport } from './format'
import { lease } from './timing'

const maxAttempts = positiveInt('JOB_ATTEMPTS', 3, 20)
export type Send = (recipient: string, text: string) => Promise<void>

export class DailyDeliveryService {
    constructor(
        private readonly repo: DeliveryRepository,
        private readonly queue: DailyQueue,
        private readonly snapshots: SnapshotService,
        private readonly projects: ProjectService
    ) {}

    async deliver(id: number, send: Send, clock = () => new Date()) {
        const { repo } = this
        const row = await this.queue.claimDelivery(id, clock())
        if (!row) return
        const { subscription: sub, revision, claim, expiresAt } = row
        const owner = { id, claim, revision }
        const current = { id: sub.id, revision, enabled: true, recipient: sub.recipient,
            user: { telegramId: sub.recipient }, project: { archivedAt: null } }
        let attempts = row.attempts
        let sentParts = row.sentParts
        let phase: 'preparing' | 'sending' = 'preparing'

        async function finish(status: DailyStatus, code: string | null = null) {
            const result = await repo.finish(owner, phase, status, code, sentParts, attempts)
            if (result.count) console.info('[daily]', id, status, attempts, code)
        }

        async function retry(code: string, wait = 0) {
            const delay = Math.max(wait, 30 * 2 ** (attempts - 1))
            const nextAttemptAt = new Date(+clock() + delay * 1000)
            if (attempts >= maxAttempts || nextAttemptAt >= expiresAt) return finish('failed', code)
            await repo.retry(owner, phase, nextAttemptAt, attempts, code)
            console.info('[daily]', id, 'retry', attempts, code)
        }

        try {
            if (!sub.enabled || sub.revision !== revision) return finish('skipped', 'CHANGED')
            let parts = row.parts
            if (!parts.length) {
                parts = formatReport(await this.snapshots.snapshot(sub, clock()))
                const saved = await repo.saveParts(owner, parts)
                if (!saved.count) return
            }
            // Parts are strictly sequential. The prefix [0, sentParts) is already acknowledged.
            while (sentParts < parts.length) {
                const actor = await this.snapshots.recipientFor(sub)
                await this.projects.authorize(sub.projectId, actor, ['project:read','cashbox:read','transaction:read'])
                const now = clock()
                if (now >= expiresAt) return finish('skipped', 'DAY_ENDED')
                attempts++
                const started = await repo.start(owner, sentParts, current, attempts, lease(now))
                if (!started.count) return finish('skipped', 'CHANGED')
                phase = 'sending'
                try {
                    await send(sub.recipient, parts[sentParts])
                } catch (error) {
                    if (!(error instanceof GrammyError)) return finish('unknown', 'TRANSPORT')
                    if (error.error_code === 429) return retry('RATE_LIMIT', error.parameters.retry_after)
                    if (error.error_code === 403) {
                        await repo.disable(current)
                        return finish('skipped', 'BLOCKED')
                    }
                    return error.error_code >= 500 ? finish('unknown', 'UPSTREAM') : finish('failed', 'REJECTED')
                }
                sentParts++
                if (sentParts === parts.length) return finish('sent')
                const advanced = await repo.advance(owner, attempts, sentParts, lease(clock()))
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
}
