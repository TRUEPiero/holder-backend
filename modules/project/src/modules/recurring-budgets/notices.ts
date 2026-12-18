import { GrammyError } from 'grammy'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { i18n } from '../../../../bot/core/i18n'
import type { ConflictRepository } from './repositories/conflict'

type Send = (recipient: string, text: string) => Promise<void>

export class ConflictNotices {
    constructor(
        private readonly repo: ConflictRepository,
        private readonly transactions: Transactions,
        private readonly translations: typeof i18n
    ) {}

    async deliver(runId: number, send: Send, now = new Date()) {
        const prepared = await this.transactions.run(async tx => {
            const item = await this.repo.claim(tx, runId, now)
            if (!item) return
            const { run, project } = item
            const recipient = project?.owner.telegramId
            if (!project || !recipient) return { ...item, message: null }
            const locale = project.owner.settings[0]?.value === 'en' ? 'en' : 'ru'
            const text = [
                this.translations.t(locale, 'rb-overlap'), project.title,
                run.schedule.title || '#' + run.scheduleId,
                run.periodStart.toISOString() + ' – ' + run.periodEnd.toISOString()
            ].join('\n')
            return { ...item, message: { recipient, text } }
        })
        if (!prepared) return
        const { token, attempts, message } = prepared
        if (!message) return this.repo.finish(runId, token, 'skipped', now)
        try {
            await send(message.recipient, message.text)
        } catch (error) {
            if (error instanceof GrammyError && error.error_code === 429 && attempts < 5) {
                const delay = Math.max(error.parameters.retry_after ?? 0, 30 * 2 ** (attempts - 1))
                console.warn('[schedule]', runId, 'retry', attempts)
                return this.repo.finish(runId, token, 'pending', new Date(+now + delay * 1000))
            }
            const state = error instanceof GrammyError && error.error_code < 500 ? 'failed' : 'unknown'
            console.warn('[schedule]', runId, state)
            return this.repo.finish(runId, token, state, now)
        }
        return this.repo.finish(runId, token, 'sent', now)
    }

    start(send: Send) {
        const poll = async () => {
            try {
                for (const { runId } of await this.repo.pending(new Date())) await this.deliver(runId, send)
            } catch { console.warn('[schedule] NOTICE_FAILED') }
            setTimeout(poll, 5000).unref()
        }
        void poll()
    }
}
