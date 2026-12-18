import { GrammyError } from 'grammy'
import { AppError } from '@common/errors'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { UserService } from '../../../../user/src/modules/user/services'
import type { i18n } from '../../../../bot/core/i18n'
import type { SummaryAccess } from '../project/summary/access'
import { Decimal, type Target } from './entity'
import { open } from './service'
import type { BudgetNotificationRepository } from './repository'
import { maxAttempts, type BudgetDeliveryRepository, type Claimed } from './repositories/delivery'

type Send = (recipient: string, text: string) => Promise<void>

export class BudgetDeliveryService {
    constructor(
        private readonly repo: BudgetDeliveryRepository,
        private readonly budgets: BudgetNotificationRepository,
        private readonly transactions: Transactions,
        private readonly access: SummaryAccess,
        private readonly users: UserService,
        private readonly translations: typeof i18n
    ) {}

    private async prepare(row: Claimed, clock: () => Date) {
        const { subscription: sub, version, spent, amount, id, claim } = row
        if (!sub.enabled || sub.version !== version || !amount || !spent) return
        const actor = await this.users.getById(sub.userId)
        if (actor.getTelegramId() !== sub.recipient) return
        const { projectId, cashboxBudgetId, categoryBudgetId } = sub
        const target: Target = cashboxBudgetId
            ? { projectId, kind: 'cashbox', budgetId: cashboxBudgetId }
            : { projectId, kind: 'category', budgetId: categoryBudgetId ?? 0 }
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, { projectId })
            const budget = await this.budgets.budget(tx, target)
            const now = clock()
            if (!budget || !open(budget, now) || budget.startDate > now) return
            const t = (key: string) => this.translations.t(actor.getLocale(), 'ba-' + key)
            const title = 'category' in budget ? budget.category.title : budget.title || budget.cashbox.title
            const percent = new Decimal(spent).times(100).div(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            const text = [
                t('title') + ' · ' + sub.project.title,
                title + ' · ' + row.levels.join('%, ') + '%',
                budget.startDate.toISOString() + ' – ' + budget.endDate.toISOString(),
                t('spent') + ' ' + spent + ' (' + percent.toFixed() + '%)',
                t('limit') + ' ' + amount,
                t('left') + ' ' + new Decimal(amount).minus(spent).toFixed()
            ].join('\n')
            const result = await this.repo.start(tx, { id, claim, state: 'preparing' }, version, sub.recipient, now)
            if (result.count) return text
        })
    }

    async deliver(id: number, send: Send, clock = () => new Date()) {
        const row = await this.transactions.run(tx => this.repo.claim(tx, id, clock()))
        if (!row) return
        const { claim, attempts, subscriptionId, version } = row
        let state: 'preparing' | 'sending' = 'preparing'
        const finish = async (result: 'sent' | 'failed' | 'unknown' | 'skipped', reason: string | null = null) => {
            const saved = await this.transactions.run(tx =>
                this.repo.finish(tx, { id, claim, state }, result, reason, subscriptionId, version))
            if (saved.count) console.info('[budget-alerts]', id, result, attempts, reason)
        }
        const retry = async (reason: string, wait = 0) => {
            if (attempts >= maxAttempts) return finish('failed', reason)
            const delay = Math.max(wait, 30 * 2 ** (attempts - 1))
            await this.repo.retry({ id, claim, state }, new Date(+clock() + delay * 1000), reason)
            console.info('[budget-alerts]', id, 'retry', attempts, reason)
        }

        let text
        try {
            text = await this.prepare(row, clock)
        } catch (error) {
            if (error instanceof AppError && [403, 404].includes(error.status)) return finish('skipped', 'ACCESS')
            return retry('PREPARE')
        }
        if (!text) return finish('skipped', 'CHANGED')
        state = 'sending'
        try {
            await send(row.subscription.recipient, text)
        } catch (error) {
            if (!(error instanceof GrammyError)) return finish('unknown', 'TRANSPORT')
            if (error.error_code === 429) return retry('RATE_LIMIT', error.parameters.retry_after)
            if (error.error_code === 403) return finish('skipped', 'BLOCKED')
            return error.error_code >= 500 ? finish('unknown', 'UPSTREAM') : finish('failed', 'REJECTED')
        }
        await finish('sent')
    }

    start(send: Send) {
        const poll = async () => {
            try {
                const now = new Date()
                await this.repo.recover(now)
                const due = await this.repo.available(now)
                if (due.length) console.info('[budget-alerts] due', due.length, 'lagMs', +now - +due[0].nextAt)
                for (const { id } of due) await this.deliver(id, send)
            } catch { console.warn('[budget-alerts] POLL_FAILED') }
            setTimeout(poll, 5000).unref()
        }
        void poll()
    }
}
