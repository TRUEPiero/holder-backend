import type { BudgetSchedule } from '@prisma/client'
import { AppError } from '@common/errors'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { JobService } from '../../../../events/src/job-service'
import type { SummaryAccess } from '../project/summary/access'
import type { BudgetNotificationRepository } from '../budget-notifications/repository'
import type { BudgetPeriods } from './periods'
import { target, type RecurringRepository, type Tx } from './repository'
import { calculate, nextBoundary } from './entity'
import { conflict, limits } from './service'

type Due = Pick<BudgetSchedule, 'id' | 'projectId' | 'version' | 'nextStart'>

function denied(error: unknown) {
    return error instanceof AppError && [403,404].includes(error.status)
}

export class RecurringRunner {
    constructor(
        private readonly repo: RecurringRepository,
        private readonly transactions: Transactions,
        private readonly access: SummaryAccess,
        private readonly budgets: BudgetNotificationRepository,
        private readonly periods: BudgetPeriods,
        private readonly jobs: JobService
    ) {}

    private async inherit(tx: Tx, row: BudgetSchedule, previous: number, budgetId: number) {
        const { projectId } = row
        const { kind } = target(row)
        const subs = await this.budgets.subscribers(tx, { projectId, kind, budgetId: previous })
        if (!subs.length) return
        const consent = await this.repo.subscribers(tx, row.id, subs.map(s => s.userId))
        const recipients = new Map(consent.filter(c => c.user.telegramId === c.recipient).map(c => [c.userId, c.recipient]))
        const data = []
        for (const { userId, thresholds, recipient } of subs) {
            if (recipients.get(userId) !== recipient) continue
            try {
                await this.access.authorize(tx, { getId: () => userId }, { projectId })
            } catch (error) {
                if (denied(error)) continue
                throw error
            }
            data.push({ projectId, userId, thresholds, recipient,
                ...(kind === 'cashbox' ? { cashboxBudgetId: budgetId } : { categoryBudgetId: budgetId }) })
        }
        if (data.length) await this.repo.subscribe(tx, data)
    }

    private async pause(tx: Tx, row: BudgetSchedule, reason: string) {
        await this.repo.update(tx, row, { enabled: false, reason })
        return 'paused'
    }

    run(due: Due, now: Date) {
        return this.transactions.serializable(conflict, async tx => {
            const row = await this.repo.find(tx, due.projectId, due.id)
            if (!row?.enabled || row.version !== due.version || +row.nextStart !== +due.nextStart ||
                row.nextStart > now || (row.retryAt && row.retryAt > now)) return 'stale'
            const { projectId, nextStart: periodStart, version } = row
            try {
                await this.access.authorize(tx, { getId: () => row.executorId }, { projectId }, ['budget:create','budget:update'])
            } catch (error) {
                if (denied(error)) return this.pause(tx, row, 'ACCESS')
                throw error
            }
            const { kind } = target(row)
            const previous = await this.repo.latest(tx, row)
            const source = await this.budgets.budget(tx, { projectId, kind, budgetId: previous })
            if (!source || ('category' in source && source.category.archivedAt)) return this.pause(tx, row, 'ARCHIVED')
            const nextStart = nextBoundary(row, periodStart)
            const periodEnd = new Date(+nextStart - 1)
            const spent = row.resetCarry ? '0' : await this.periods.spent(tx, projectId, source, now)
            let snapshot
            try {
                snapshot = calculate(limits(row), row.resetCarry ? '0' : source.amount.toFixed(), spent)
            } catch (error) {
                if (error instanceof AppError && error.code === 'AMOUNT_OVERFLOW') return this.pause(tx, row, error.code)
                throw error
            }
            const created = await this.periods.insert(tx, row, periodEnd, snapshot.amount)
            const result = created ? (kind === 'cashbox' ? { cashboxBudgetId: created.id } : { categoryBudgetId: created.id })
                : { reason: 'OVERLAP', notice: { create: { state: periodEnd < now ? 'skipped' as const : 'pending' as const } } }
            await this.repo.record(tx, {
                scheduleId: row.id, periodStart, periodEnd, calculatedAt: now, version,
                sourceBudgetId: row.resetCarry ? null : previous, snapshot, ...result
            })
            if (created) await this.inherit(tx, row, previous, created.id)
            const advanced = await this.repo.update(tx, row, { nextStart, resetCarry: !created, retryAt: null, failures: 0 })
            if (!advanced) throw conflict()
            return created ? 'created' : 'skipped'
        })
    }

    async process(due: Due, now: Date) {
        try {
            const result = await this.run(due, now)
            console.info('[schedule]', due.id, result, 'lagMs', +now - +due.nextStart)
        } catch {
            await this.transactions.serializable(conflict, async tx => {
                const row = await this.repo.find(tx, due.projectId, due.id)
                if (!row?.enabled || row.version !== due.version) return
                const failures = row.failures + 1
                const retryAt = new Date(+now + 60000 * 2 ** (failures - 1))
                await this.repo.update(tx, row, failures >= 5
                    ? { failures, enabled: false, reason: 'RETRY_LIMIT' } : { failures, retryAt })
                console.warn('[schedule]', due.id, failures >= 5 ? 'paused' : 'retry', failures)
            })
        }
    }

    async tick(now: Date) {
        const period = new Date(Math.floor(+now / 60000) * 60000)
        let batch: Due[] = []
        await this.jobs.runPeriod('recurring-budgets', period, {
            execute: async tx => { batch = await this.repo.due(tx, now) }
        })
        // A crash after planning leaves nextStart due for the following minute.
        for (let page = 0; batch.length && page < 3; page++) {
            if (page > 0) batch = await this.transactions.run(tx => this.repo.due(tx, now))
            for (const due of batch) await this.process(due, now)
        }
    }

    start() {
        const poll = async () => {
            try { await this.tick(new Date()) } catch { console.warn('[schedule] POLL_FAILED') }
            setTimeout(poll, 60000).unref()
        }
        void poll()
    }
}
