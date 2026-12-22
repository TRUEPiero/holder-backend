import { GrammyError } from 'grammy'
import { AccessDeniedError, NotFoundError } from '@common/errors'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { UserService } from '../../../../user/src/modules/user/services'
import type { i18n } from '../../../../bot/core/i18n'
import type { SummaryAccess } from '../project/summary/access'
import type { OperationRepository } from './repository'

type Send = (recipient: string, text: string) => Promise<void>

export class OperationWorker {
    constructor(private readonly repo: OperationRepository, private readonly transactions: Transactions,
        private readonly access: SummaryAccess, private readonly users: UserService,
        private readonly translations: typeof i18n) {}

    async poll(send: Send) {
        const rows = await this.repo.ready(new Date())
        for (const row of rows) await this.deliver(row.id, send)
    }

    async metrics() {
        return (await this.repo.metrics()).map(row => ({
            status: row.status, count: row._count, attempts: row._sum.attempts,
            oldestMs: row._min.createdAt ? Date.now() - row._min.createdAt.getTime() : 0
        }))
    }

    private async prepare(id: number, claim: string) {
        const initial = await this.transactions.run(tx => this.repo.load(tx, id, claim))
        if (!initial) return
        const actor = await this.users.getById(initial.subscription.userId)
        return this.transactions.run(async tx => {
            const row = await this.repo.load(tx, id, claim)
            if (!row) return
            const { subscription: sub, transfer: { expense, income } } = row
            const { recipient, projectId } = sub
            const first = expense ?? income
            if (!first || !sub.enabled || !recipient || sub.project.archivedAt || sub.revision !== row.revision ||
                recipient !== sub.user.telegramId || row.expiresAt <= new Date() ||
                [expense, income].some(leg => leg && leg.cashbox.projectId !== projectId)) return
            await this.access.authorize(tx, actor, { projectId })
            const kind = expense && income ? 'transfer' : expense ? 'expense' : 'income'
            const label = this.translations.t(actor.getLocale(), 'posted-' + kind)
            const accounts = [expense?.cashbox.title, income?.cashbox.title].filter(Boolean).join(' → ')
            const text = [sub.project.title, label + ' ' + first.amount.toFixed(), accounts, first.createdAt.toISOString()].join('\n')
            if (!(await this.repo.sending(tx, id, claim, new Date())).count) return
            return { recipient, text, attempt: row.attempts + 1, expires: row.expiresAt }
        })
    }

    async deliver(id: number, send: Send) {
        const claim = crypto.randomUUID()
        if (!(await this.repo.claim(id, claim, new Date())).count) return
        const message = await this.prepare(id, claim).catch(error => {
            if (!(error instanceof AccessDeniedError || error instanceof NotFoundError)) throw error
        })
        if (!message) return this.repo.finish(id, claim, 'skipped', 'INELIGIBLE')
        try {
            await send(message.recipient, message.text)
        } catch (error) {
            if (!(error instanceof GrammyError)) return this.repo.finish(id, claim, 'uncertain', 'LOST_ACK')
            const code = error.error_code
            const delay = Math.max(error.parameters.retry_after ?? 0, 30 * 2 ** (message.attempt - 1))
            const next = new Date(Date.now() + delay * 1000)
            if ((code === 429 || code >= 500) && message.attempt < 5 && next < message.expires)
                return this.repo.finish(id, claim, 'pending', String(code), next)
            return this.repo.finish(id, claim, 'failed', String(code))
        }
        // A failed acknowledgement stays in sending until recovery marks it uncertain.
        return this.repo.finish(id, claim, 'sent', null)
    }
}
