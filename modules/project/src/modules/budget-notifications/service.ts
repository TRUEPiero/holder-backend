import { NotFoundError } from '@common/errors'
import type { BudgetSubscription, Prisma } from '@prisma/client'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { UserEntity } from '../../../../user/src/modules/user/entities/User'
import type { SummaryAccess } from '../project/summary/access'
import type { ReportRepository } from '../transaction/repositories/report'
import type { CategoryBudgetRepository } from '../category-budgets/repository'
import { categorySpent } from '../category-budgets/entity'
import { conflict, crossed, defaults, validate, type Kind, type Target } from './entity'
import type { AlertBudget, BudgetNotificationRepository } from './repository'

type Tx = Prisma.TransactionClient

function view(row: BudgetSubscription | null) {
    return { enabled: row?.enabled ?? false, thresholds: row?.thresholds ?? defaults, version: row?.version ?? 0 }
}

export function open(row: AlertBudget, now: Date) {
    return row.endDate >= now && ('isActive' in row ? row.isActive : !row.finishedAt && !row.category.archivedAt)
}

export class BudgetNotificationService {
    constructor(
        private readonly repo: BudgetNotificationRepository,
        private readonly transactions: Transactions,
        private readonly access: SummaryAccess,
        private readonly accounts: ReportRepository,
        private readonly categories: CategoryBudgetRepository
    ) {}

    private async spent(tx: Tx, target: Target, budget: AlertBudget, now: Date) {
        if (budget.startDate > now) return '0'
        if ('cashboxId' in budget) {
            const { cashboxId, startDate, endDate, amount } = budget
            return (await this.accounts.spending(target.projectId, cashboxId, startDate, endDate, amount, tx)).spent
        }
        return categorySpent(await this.categories.expenses(tx, budget, now)).toFixed()
    }

    list(projectId: number, actor: UserEntity, kind: Kind, afterId = 0) {
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, { projectId })
            const rows = await this.repo.choices(tx, projectId, kind, afterId, new Date())
            return { data: rows.slice(0, 8), nextAfterId: rows.length > 8 ? rows[7].id : null }
        }, { isolationLevel: 'RepeatableRead' })
    }

    get(target: Target, actor: UserEntity) {
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, { projectId: target.projectId })
            if (!await this.repo.budget(tx, target)) throw new NotFoundError('BUDGET')
            return view(await this.repo.setting(tx, target, actor.getId()))
        }, { isolationLevel: 'RepeatableRead' })
    }

    set(target: Target, actor: UserEntity, version: number, levels: number[] | null) {
        if (levels) validate(levels)
        const userId = actor.getId()
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, actor, { projectId: target.projectId })
            await this.repo.lock(tx, target)
            const budget = await this.repo.budget(tx, target)
            if (!budget) throw new NotFoundError('BUDGET')
            const current = await this.repo.setting(tx, target, userId)
            const now = new Date()
            const { telegramId } = await this.repo.recipient(tx, userId)
            if (levels && (!telegramId || !open(budget, now))) throw conflict()
            const state = view(current)
            if (!levels && !state.enabled) return state
            if (levels && current?.enabled && current.recipient === telegramId &&
                levels.join() === current.thresholds.join()) return state
            if (state.version !== version) throw conflict()
            const row = await this.repo.save(tx, target, userId, current, {
                enabled: Boolean(levels), thresholds: levels ?? state.thresholds,
                recipient: telegramId ?? ''
            })
            if (levels) {
                const spent = await this.spent(tx, target, budget, now)
                const baseline = crossed(budget.amount.toFixed(), spent, levels, [])
                if (baseline.length) await this.repo.mark(tx, baseline.map(threshold => ({ subscriptionId: row.id, threshold })))
            }
            return view(row)
        })
    }

    stop(actor: UserEntity) {
        return this.transactions.run(tx => this.repo.stop(tx, actor.getId()))
    }

    async payment(tx: Tx, projectId: number, cashboxId: number | null, categories: (number | null)[]) {
        const ids = categories.filter((id): id is number => id !== null)
        const targets = await this.repo.affected(tx, projectId, cashboxId, ids, new Date())
        for (const target of targets) await this.check(tx, target)
    }

    async check(tx: Tx, target: Target) {
        await this.repo.lock(tx, target)
        const subscriptions = await this.repo.subscribers(tx, target)
        if (!subscriptions.length) return
        const budget = await this.repo.budget(tx, target)
        const now = new Date()
        if (!budget || !open(budget, now) || budget.startDate > now) return
        const amount = budget.amount.toFixed()
        const spent = await this.spent(tx, target, budget, now)
        const events = []
        const marks = []
        for (const sub of subscriptions) {
            const levels = crossed(amount, spent, sub.thresholds, sub.reached.map(r => r.threshold))
            if (!levels.length) continue
            for (const threshold of levels) marks.push({ subscriptionId: sub.id, threshold })
            events.push({ subscriptionId: sub.id, levels, version: sub.version, amount, spent })
        }
        if (!events.length) return
        const result = await this.repo.mark(tx, marks)
        if (result.count !== marks.length) throw conflict()
        await this.repo.enqueue(tx, events)
    }
}
