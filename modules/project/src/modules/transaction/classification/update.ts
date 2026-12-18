import type { BudgetNotificationService } from '../../budget-notifications/service'
import type { Transactions } from '../../../../../../src/repositories/transactions'
import type { ClassificationRepository } from '../repositories/classification'
import type { PrismaTxClient as Tx } from '@shared-types/index'
import { NotFoundError } from '@common/errors'
import { classification, normalize, type Selection } from './selection'
import { conflict, invalid } from './transaction'

export class ClassificationService {
    constructor(
        private readonly repo: ClassificationRepository,
        private readonly transactions: Transactions,
        private readonly alerts: BudgetNotificationService
    ) {}

    async resolve(tx: Tx, projectId: number, { categoryId, tagIds }: Selection) {
        if (categoryId != null) {
            const category = await this.repo.category(tx, projectId, categoryId)
            if (!category) throw new NotFoundError('CATEGORY')
            if (category.archivedAt) throw conflict()
        }
        const category = categoryId === undefined ? {} : { categoryId }
        if (tagIds === undefined) return category
        if (tagIds.length) {
            const count = await this.repo.countTags(tx, projectId, tagIds)
            if (count !== tagIds.length) throw new NotFoundError('TAG')
        }
        return { ...category, tagId: tagIds[0] ?? null, extraTagSetId: await this.repo.extraSet(tx, projectId, tagIds.slice(1)) }
    }

    update(projectId: number, cashboxId: number, id: number, input: Selection & { version: number }) {
        const selection = normalize(input)
        if (selection.tagIds === undefined && selection.categoryId === undefined) throw invalid()
        return this.transactions.serializable(conflict, async tx => {
            const scope = { id, cashboxId, cashbox: { projectId, project: { archivedAt: null } } }
            const original = await this.repo.original(tx, scope)
            if (!original) throw new NotFoundError('TRANSACTION')
            if (original.cashbox.archivedAt || original.classificationVersion !== input.version) throw conflict()

            // Serialize with cancellation on the same transfer, without changing its state.
            const claim = await this.repo.claim(tx, id)
            if (!claim.count) {
                // Legacy external entries may predate Transfer. Never edit a reversal or an internal leg.
                const standalone = await this.repo.standalone(tx, scope)
                if (!standalone) throw conflict()
            }
            const data = await this.resolve(tx, projectId, selection)
            const changed = await this.repo.change(tx, scope, input, data)
            if (!changed.count) throw conflict()
            const row = await this.repo.updated(tx, scope)
            if (original.type === 'expense' && original.categoryId !== row.categoryId) {
                await this.alerts.payment(tx, projectId, null, [original.categoryId, row.categoryId])
            }
            return classification(row, projectId)
        })
    }
}
