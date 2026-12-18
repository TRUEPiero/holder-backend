import type { BudgetNotificationService } from '../budget-notifications/service'
import { categorySpent } from './entity'
import { Prisma } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { UserEntity } from '../../../../user/src/modules/user/entities/User'
import type { ProjectService } from '../project/services'
import type { SummaryAccess } from '../project/summary/access'
import { Money } from '../cashbox/entities/Money'
import { budgetInsights } from '../budget/insights'
import { conflict, period, revision, statusAt, type Revision, type Status } from './entity'
import type { Budget, CategoryBudgetRepository } from './repository'

type Tx = Prisma.TransactionClient
type Input = { categoryId: number, amount: string, startDate: string, endDate: string }
type Page = { afterId?: number, limit?: number, status?: Status }
const Decimal = Prisma.Decimal.clone({ precision: 160 })

function metadata(row: Budget, now: Date) {
    return {
        id: row.id, projectId: row.projectId, categoryId: row.categoryId,
        title: row.category.title, parentId: row.category.parentId,
        startDate: row.startDate.toISOString(), endDate: row.endDate.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null, status: statusAt(row, now),
        version: row.version, asOf: now.toISOString(), amount: row.amount.toFixed()
    }
}

export class CategoryBudgetService {
    constructor(
        private readonly projects: ProjectService,
        private readonly access: SummaryAccess,
        private readonly transactions: Transactions,
        private readonly repo: CategoryBudgetRepository,
        private readonly alerts: BudgetNotificationService
    ) {}

    private async read<T>(projectId: number, actor: UserEntity, work: (tx: Tx, now: Date) => Promise<T>) {
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, { projectId })
            return work(tx, new Date())
        }, { isolationLevel: 'RepeatableRead' })
    }

    private async require(tx: Tx, projectId: number, id: number) {
        const row = await this.repo.find(tx, projectId, id)
        if (!row) throw new NotFoundError('CATEGORY_BUDGET')
        return row
    }

    private async details(tx: Tx, row: Budget, now: Date) {
        const card = metadata(row, now)
        const endDate = row.finishedAt ?? row.endDate
        const until = now < endDate ? now : endDate
        const rows = until < row.startDate ? [] : await this.repo.expenses(tx, row, until)
        const spent = categorySpent(rows)
        const totals = {
            amount: card.amount, spent: spent.toFixed(), remaining: new Decimal(card.amount).minus(spent).toFixed()
        }
        const range = { startDate: row.startDate, endDate, isActive: card.status === 'active' }
        return { ...card, ...totals, ...budgetInsights(range, totals, now) }
    }

    list(projectId: number, actor: UserEntity, { afterId = 0, limit = 10, status }: Page = {}) {
        return this.read(projectId, actor, async (tx, now) => {
            const rows = await this.repo.list(tx, projectId, now, status, afterId, limit)
            const data = rows.slice(0, limit).map(row => metadata(row, now))
            return { data, nextAfterId: rows.length > limit ? rows[limit - 1].id : null }
        })
    }

    get(projectId: number, actor: UserEntity, id: number) {
        return this.read(projectId, actor, async (tx, now) =>
            this.details(tx, await this.require(tx, projectId, id), now))
    }

    async create(projectId: number, actor: UserEntity, input: Input) {
        await this.projects.authorize(projectId, actor, 'budget:create')
        const amount = new Money(input.amount).get()
        const scope = { projectId, categoryId: input.categoryId, ...period(input.startDate, input.endDate) }
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, actor, { projectId }, 'budget:create')
            const category = await this.repo.category(tx, projectId, input.categoryId)
            if (!category) throw new NotFoundError('CATEGORY')
            if (category.archivedAt || await this.repo.overlap(tx, scope)) throw conflict()
            const row = await this.repo.create(tx, { ...scope, amount }, actor.getId())
            return this.details(tx, row, new Date())
        })
    }

    async update(projectId: number, actor: UserEntity, id: number, patch: Revision) {
        await this.projects.authorize(projectId, actor, 'budget:update')
        return this.transactions.serializable(conflict, async tx => {
            await this.access.authorize(tx, actor, { projectId }, 'budget:update')
            const row = await this.require(tx, projectId, id)
            if (row.version !== patch.version) throw conflict()
            const now = new Date()
            const changes = revision(row, Boolean(row.category.archivedAt), patch, now)
            const updated = await this.repo.update(tx, row, changes, actor.getId())
            if (!updated.count) throw conflict()
            if (patch.amount !== undefined) await this.alerts.check(tx, { projectId, kind: 'category', budgetId: id })
            return this.details(tx, await this.require(tx, projectId, id), now)
        })
    }
}
