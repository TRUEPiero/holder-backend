import { NotFoundError } from '@common/errors'
import { classification, classificationInclude, normalize, resolveSelection, type Selection } from './selection'
import { conflict, invalid, serializable } from './transaction'

export function updateClassification(projectId: number, cashboxId: number, id: number, input: Selection & { version: number }) {
    const selection = normalize(input)
    if (selection.tagIds === undefined && selection.categoryId === undefined) throw invalid()
    return serializable(async tx => {
        const scope = { id, cashboxId, cashbox: { projectId, project: { archivedAt: null } } }
        const original = await tx.transaction.findFirst({
            where: scope, select: { cashbox: { select: { archivedAt: true } }, classificationVersion: true }
        })
        if (!original) throw new NotFoundError('TRANSACTION')
        if (original.cashbox.archivedAt || original.classificationVersion !== input.version) throw conflict()

        // Serialize with cancellation on the same transfer, without changing its state.
        const claim = await tx.transfer.updateMany({
            where: {
                cancelAt: null, cancelExpenseId: null, cancelIncomeId: null,
                OR: [{ expenseId: id, incomeId: null }, { incomeId: id, expenseId: null }]
            },
            data: { cancelAt: null }
        })
        if (!claim.count) {
            // Legacy external entries may predate Transfer. Never edit a reversal or an internal leg.
            const standalone = await tx.transaction.findFirst({
                where: {
                    ...scope, transferExpense: null, transferIncome: null,
                    cancelTransferExpense: null, cancelTransferIncome: null
                },
                select: { id: true }
            })
            if (!standalone) throw conflict()
        }
        const data = await resolveSelection(tx, projectId, selection)
        const changed = await tx.transaction.updateMany({
            where: { ...scope, classificationVersion: input.version },
            data: { ...data, classificationVersion: { increment: 1 } }
        })
        if (!changed.count) throw conflict()
        const row = await tx.transaction.findFirstOrThrow({ where: scope, include: classificationInclude })
        return classification(row, projectId)
    })
}
