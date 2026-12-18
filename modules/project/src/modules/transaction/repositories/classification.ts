import type { PrismaTxClient as Tx } from '@shared-types/index'
import type { Prisma } from '@prisma/client'
import { classificationInclude } from '../classification/selection'

type Scope = { id: number, cashboxId: number, cashbox: { projectId: number, project: { archivedAt: null } } }

export class ClassificationRepository {
    category(tx: Tx, projectId: number, categoryId: number) {
        return tx.category.findFirst({ where: { id: categoryId, projectId } })
    }

    countTags(tx: Tx, projectId: number, tagIds: number[]) {
        return tx.transactionTag.count({ where: { projectId, id: { in: tagIds } } })
    }

    original(tx: Tx, scope: Scope) {
        return tx.transaction.findFirst({
            where: scope, select: { cashbox: { select: { archivedAt: true } }, classificationVersion: true,
                categoryId: true, type: true }
        })
    }

    claim(tx: Tx, id: number) {
        return tx.transfer.updateMany({
            where: {
                cancelAt: null, cancelExpenseId: null, cancelIncomeId: null,
                OR: [{ expenseId: id, incomeId: null }, { incomeId: id, expenseId: null }]
            },
            data: { cancelAt: null }
        })
    }

    standalone(tx: Tx, scope: Scope) {
        return tx.transaction.findFirst({
            where: {
                ...scope, transferExpense: null, transferIncome: null,
                cancelTransferExpense: null, cancelTransferIncome: null
            },
            select: { id: true }
        })
    }

    change(tx: Tx, scope: Scope, input: { version: number }, data: Prisma.TransactionUncheckedUpdateManyInput) {
        return tx.transaction.updateMany({
            where: { ...scope, classificationVersion: input.version },
            data: { ...data, classificationVersion: { increment: 1 } }
        })
    }

    updated(tx: Tx, scope: Scope) {
        return tx.transaction.findFirstOrThrow({ where: scope, include: classificationInclude })
    }

    async extraSet(tx: Tx, projectId: number, ids: number[]) {
        if (!ids.length) return null
        const key = ids.join(',')
        const set = await tx.tagSet.upsert({
            where: { projectId_key: { projectId, key } },
            create: { projectId, key }, update: { key }, select: { id: true }
        })
        await tx.tagSetMember.createMany({
            data: ids.map(tagId => ({ projectId, setId: set.id, tagId })), skipDuplicates: true
        })
        return set.id
    }
}
