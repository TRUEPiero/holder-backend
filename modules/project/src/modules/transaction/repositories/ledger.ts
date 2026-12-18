import { AppError, NotFoundError } from '@common/errors'
import type { PrismaTxClient as Tx } from '@shared-types/index'
import type { Transaction } from '@prisma/client'
import type { TransactionTag } from '../types'

type Legs = Pick<Transaction, 'id' | 'type' | 'cashboxId'>[]

export class LedgerRepository {
    link(tx: Tx, legs: Legs) {
        return tx.transfer.create({ data: {
            expenseId: legs.find(leg => leg.type === 'expense')?.id,
            incomeId: legs.find(leg => leg.type === 'income')?.id
        } })
    }

    findTransfer(tx: Tx, match: { id: number, cashboxId: number, cashbox: { projectId: number } }) {
        return tx.transfer.findFirst({
            where: { OR: [{ income: match }, { expense: match }] },
            select: { id: true }
        })
    }

    claimCancellation(tx: Tx, transfer: { id: number }) {
        return tx.transfer.updateMany({
            where: { id: transfer.id, cancelAt: null, cancelExpenseId: null, cancelIncomeId: null },
            data: { cancelAt: new Date() }
        })
    }

    original(tx: Tx, transfer: { id: number }) {
        return tx.transfer.findUniqueOrThrow({
            where: { id: transfer.id }, include: { expense: true, income: true }
        })
    }

    linkCancellation(tx: Tx, transfer: { id: number }, legs: Legs) {
        return tx.transfer.update({ where: { id: transfer.id }, data: {
            cancelExpenseId: legs.find(leg => leg.type === 'income')?.id,
            cancelIncomeId: legs.find(leg => leg.type === 'expense')?.id
        } })
    }

    lockRequest(tx: Tx, scope: string) {
        return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`
    }

    request(tx: Tx, authorId: number, key: string) {
        return tx.ledgerRequest.findUnique({ where: { authorId_key: { authorId, key } } })
    }

    remember(tx: Tx, authorId: number, key: string, data: { fingerprint: string, result: string, expiresAt: Date }) {
        return tx.ledgerRequest.upsert({ where: { authorId_key: { authorId, key } }, create: { authorId, key, ...data }, update: data })
    }

    enqueue(tx: Tx, projectId: number, legs: Legs) {
        return tx.balanceEvent.createMany({ data: legs.map(leg => ({ projectId, cashboxId: leg.cashboxId })) })
    }

    async lockAccounts(tx: Tx, projectId: number, ids: number[]) {
        // Lock both sides in a stable order even for simultaneous reverse transfers.
        for (const id of [...ids].sort((a,b) => a - b)) {
            if (!id) throw new NotFoundError('CASHBOX')
            const rows = await tx.$queryRaw<{ id: number }[]>`
                SELECT c.id FROM cashbox c JOIN project p ON p.id=c.project_id
                WHERE c.id=${id} AND p.id=${projectId} AND c."archivedAt" IS NULL AND p."archivedAt" IS NULL
                FOR UPDATE OF c FOR SHARE OF p`
            if (!rows.length) throw new NotFoundError('CASHBOX')
        }
    }

    async write(tx: Tx, data: Pick<Transaction, 'amount'|'type'|'authorId'|'cashboxId'|'description'|'tagId'> & Partial<Pick<Transaction, 'categoryId' | 'extraTagSetId'>>) {
        const balance = data.type === 'income' ? { increment: data.amount } : { decrement: data.amount }
        await tx.cashbox.update({ where: { id: data.cashboxId }, data: { balance } })
        return tx.transaction.create({ data, include: { tag: true } })
    }

    async getFirstTagOrCreate(tx: Tx, projectId: number, tag?: TransactionTag) {
        if (!tag) return
        if (tag.id !== undefined) {
            const owned = await tx.transactionTag.findFirst({
                where: { projectId, OR: [{ id: tag.id }, { legacyId: tag.id }] }
            })
            if (!owned) throw new NotFoundError('TAG')
            return owned
        }
        const title = tag.title?.trim()
        if (!title) throw new AppError('INVALID_TAG', 422)
        return tx.transactionTag.upsert({
            where: { projectId_title: { projectId, title } },
            create: { projectId, title }, update: { title }
        })
    }
}
