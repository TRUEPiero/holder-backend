import type { BudgetSchedule } from '@prisma/client'
import { AppError, NotFoundError } from '@common/errors'
import type { UserEntity } from '../../../../user/src/modules/user/entities/User'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { ProjectService } from '../project/services'
import type { SummaryAccess } from '../project/summary/access'
import type { Kind } from '../budget-notifications/entity'
import type { BudgetNotificationRepository } from '../budget-notifications/repository'
import { open } from '../budget-notifications/service'
import { nextBoundary, preview, positive, type Schedule, type calculate } from './entity'
import { target, type Page, type RecurringRepository, type Tx } from './repository'
import type { BudgetPeriods } from './periods'

export type Input = Pick<Schedule, 'frequency' | 'mode'> & {
    kind: Kind, sourceBudgetId: number, carryEnabled?: boolean, carryCap?: string | null
}
export type Revision = Partial<Pick<Schedule, 'baseAmount' | 'carryEnabled' | 'carryCap'>> & {
    version: number, title?: string | null, description?: string | null, enabled?: boolean
}
export const conflict = () => new AppError('SCHEDULE_CONFLICT', 409)
export const invalid = () => new AppError('INVALID_SCHEDULE', 422)

export function limits(row: BudgetSchedule) {
    return { baseAmount: row.baseAmount.toFixed(), carryCap: row.carryCap?.toFixed() ?? null, carryEnabled: row.carryEnabled }
}

function view(row: BudgetSchedule) {
    const { id, title, description, frequency, mode, enabled, version, nextStart, reason, anchor } = row
    return { id, ...target(row), title, description, frequency, mode, enabled, version, nextStart, reason, anchor, ...limits(row) }
}

function page<T extends { id: number }>(rows: T[], { limit = 10 }: Page) {
    return { data: rows.slice(0, limit), nextAfterId: rows.length > limit ? rows[limit - 1].id : null }
}

function isSnapshot(value: unknown): value is ReturnType<typeof calculate> {
    if (!value || typeof value !== 'object') return false
    const fields = new Map(Object.entries(value))
    return ['baseAmount','previous','spent','remaining','carry','amount'].every(key => typeof fields.get(key) === 'string')
        && typeof fields.get('carryEnabled') === 'boolean'
        && (fields.get('carryCap') === null || typeof fields.get('carryCap') === 'string')
}

export class RecurringBudgetService {
    constructor(
        private readonly repo: RecurringRepository,
        private readonly transactions: Transactions,
        private readonly projects: ProjectService,
        private readonly access: SummaryAccess,
        private readonly budgets: BudgetNotificationRepository,
        private readonly periods: BudgetPeriods
    ) {}

    private async scope<T>(projectId: number, actor: UserEntity, manage: boolean, work: (tx: Tx) => Promise<T>) {
        if (manage) await this.projects.authorize(projectId, actor, ['budget:create','budget:update'])
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, actor, { projectId }, manage ? ['budget:create','budget:update'] : undefined)
            return work(tx)
        })
    }

    private async require(tx: Tx, projectId: number, id: number) {
        const row = await this.repo.find(tx, projectId, id)
        if (!row) throw new NotFoundError('SCHEDULE')
        return row
    }

    list(pid: number, actor: UserEntity, options: Page = {}) {
        return this.scope(pid, actor, false, async tx => page((await this.repo.list(tx, pid, options)).map(view), options))
    }

    sources(pid: number, actor: UserEntity, kind: Kind, options: Page = {}) {
        return this.scope(pid, actor, false, async tx => page(await this.repo.sources(tx, pid, kind, new Date(), options), options))
    }

    get(pid: number, actor: UserEntity, id: number, manage = false) {
        return this.scope(pid, actor, manage, async tx => {
            const row = await this.require(tx, pid, id)
            const consent = await this.repo.consent(tx, id, actor.getId())
            return { ...view(row), notifications: { enabled: consent?.enabled ?? false, version: consent?.version ?? 0 } }
        })
    }

    runs(pid: number, actor: UserEntity, id: number, options: Page = {}) {
        return this.scope(pid, actor, false, async tx => {
            await this.require(tx, pid, id)
            const rows = await this.repo.runs(tx, id, options)
            return page(rows.map(row => {
                if (!isSnapshot(row.snapshot)) throw Error('Invalid budget snapshot')
                return { ...row, snapshot: row.snapshot }
            }), options)
        })
    }

    private async prepare(tx: Tx, projectId: number, input: Input) {
        const { kind, sourceBudgetId: budgetId, frequency, mode, carryEnabled = false, carryCap = null } = input
        if (carryCap !== null && !carryEnabled) throw invalid()
        const source = await this.budgets.budget(tx, { projectId, kind, budgetId })
        if (!source) throw new NotFoundError('BUDGET')
        const now = new Date()
        if (!open(source, now)) throw conflict()
        const plan = { frequency, mode, carryEnabled, carryCap, anchor: source.startDate, baseAmount: source.amount.toFixed() }
        const spent = await this.periods.spent(tx, projectId, source, now)
        const result = preview(plan, { amount: plan.baseAmount, endDate: source.endDate }, spent)
        const fields = 'cashboxId' in source
            ? { cashboxId: source.cashboxId, sourceCashboxId: budgetId, title: source.title, description: source.description }
            : { categoryId: source.categoryId, sourceCategoryId: budgetId, title: source.category.title, description: null }
        return { result, data: { ...plan, ...fields, nextStart: result.nextStart, firstStart: result.nextStart } }
    }

    preview(pid: number, actor: UserEntity, input: Input) {
        return this.scope(pid, actor, true, async tx => (await this.prepare(tx, pid, input)).result)
    }

    async create(pid: number, actor: UserEntity, input: Input, key: string) {
        if (!/^[!-~]{1,128}$/.test(key)) throw invalid()
        const creatorId = actor.getId()
        const fingerprint = JSON.stringify([input.kind, input.sourceBudgetId, input.frequency, input.mode,
            input.carryEnabled ?? false, input.carryCap ?? null])
        const replay = async (tx: Tx) => {
            const existing = await this.repo.replay(tx, pid, creatorId, key)
            if (existing && existing.fingerprint !== fingerprint) throw conflict()
            return existing
        }
        try {
            return await this.scope(pid, actor, true, async tx => {
                const existing = await replay(tx)
                if (existing) return view(existing)
                const { data } = await this.prepare(tx, pid, input)
                return view(await this.repo.create(tx, { ...data, projectId: pid, key, fingerprint, creatorId, executorId: creatorId }))
            })
        } catch (error) {
            // A simultaneous identical request may have won the unique key.
            if (!(error instanceof AppError) || error.status !== 409) throw error
            const existing = await this.scope(pid, actor, true, replay)
            if (!existing) throw error
            return view(existing)
        }
    }

    update(pid: number, actor: UserEntity, id: number, patch: Revision) {
        return this.scope(pid, actor, true, async tx => {
            const row = await this.require(tx, pid, id)
            if (row.version !== patch.version) throw conflict()
            const { baseAmount, title, description, enabled, carryEnabled, carryCap } = patch
            if (Object.keys(patch).length < 2 || title?.trim() === '' || description?.trim() === '') throw invalid()
            if (baseAmount !== undefined) positive(baseAmount)
            if (carryCap != null) {
                positive(carryCap)
                if (!(carryEnabled ?? row.carryEnabled)) throw invalid()
            }
            const resume = enabled && !row.enabled
            const now = new Date()
            if (resume) {
                const source = await this.budgets.budget(tx, {
                    projectId: pid, kind: target(row).kind, budgetId: target(row).sourceBudgetId
                })
                if (!source || ('category' in source && source.category.archivedAt)) throw conflict()
            }
            const updated = await this.repo.update(tx, row, {
                title, description, baseAmount, enabled, carryEnabled, carryCap: carryEnabled === false ? null : carryCap,
                ...(resume ? { enabled: true, reason: null, executorId: actor.getId(), failures: 0,
                    retryAt: null, resetCarry: true,
                    nextStart: row.nextStart > now ? row.nextStart : nextBoundary(row, now) } : {})
            })
            if (!updated) throw conflict()
            return view(updated)
        })
    }

    consent(pid: number, actor: UserEntity, id: number, enabled: boolean, version: number) {
        return this.scope(pid, actor, false, async tx => {
            const row = await this.require(tx, pid, id)
            const userId = actor.getId()
            const old = await this.repo.consent(tx, id, userId)
            if ((old?.version ?? 0) !== version) throw conflict()
            const { telegramId } = await this.budgets.recipient(tx, userId)
            if (enabled) {
                const budgetId = await this.repo.latest(tx, row)
                const sub = await this.budgets.setting(tx, { projectId: pid, kind: target(row).kind, budgetId }, userId)
                if (!telegramId || !sub?.enabled || sub.recipient !== telegramId) throw conflict()
            }
            const saved = await this.repo.saveConsent(tx, id, userId, enabled, telegramId ?? '')
            return { enabled: saved.enabled, version: saved.version }
        })
    }
}
