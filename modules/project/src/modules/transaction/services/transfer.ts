import { conflict, read, validateKey } from '../../favorites/repository'
import { normalize, resolveSelection, type Selection } from '../classification/selection'
import { updateClassification } from '../classification/update'
import { invalid } from '../classification/transaction'
import { createHash } from 'node:crypto'
import { AppError, NotFoundError } from '@common/errors'
import db from '@common/prisma'
import { positiveInt } from '@common/limits'
import { Money } from '../../cashbox/entities/Money'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { ProjectService } from '../../project/services'
import type { PrismaTxClient } from '@shared-types/index'
import type { Prisma, Transaction } from '@prisma/client'
import type { ParamsBetween, ParamsExternal, TransactionTag } from '../types'
import { AlreadyCanceledError, SameIdError } from '../errors'

type Leg = Prisma.TransactionGetPayload<{ include: { tag: true } }>
const retention = positiveInt('LEDGER_KEY_DAYS', 7, 3650) * 86400000

export class TransferService {
    constructor(private projectService: ProjectService) {}

    async classify(projectId: number, cashboxId: number, id: number, user: UserEntity, input: Selection & { version: number }) {
        await this.projectService.authorize(projectId, user, 'transaction:create')
        return updateClassification(projectId, cashboxId, id, input)
    }

    transferMoneyBetweenCashbox(projectId: number, cashboxId: number, request: ParamsBetween, user: UserEntity, key?: string) {
        if ('categoryId' in request || 'tagIds' in request) throw invalid()
        if (cashboxId === request.to) throw new SameIdError()
        const { to, amount, description, tag } = request
        return this.post(projectId, cashboxId, { to, amount, description, tag }, user, key)
    }

    async transferWithExternal(projectId: number, cashboxId: number, request: ParamsExternal, user: UserEntity, key?: string) {
        const [leg] = await this.post(projectId, cashboxId, request, user, key)
        return leg
    }

    async applyFavorite(projectId: number, id: number, user: UserEntity,
        input: { version: number, amount?: string }, key: string) {
        await this.projectService.authorize(projectId, user, [
            'project:read','cashbox:read','transaction:read','transaction:create'
        ])
        validateKey(key)
        const { version } = input
        const amount = input.amount === undefined ? null : new Money(input.amount).get()
        const userId = user.getId()
        const scope = { projectId, userId }
        const command = ['favorite', projectId, id, version, amount?.toFixed() ?? null]
        const [leg] = await this.execute(projectId, userId, key, command, async tx => {
            // Serialize new purchases with edits and deletion without consuming a version.
            const locked = await tx.favoriteTransaction.updateMany({
                where: { ...scope, id, version, deletedAt: null }, data: { version }
            })
            if (!locked.count) {
                const own = await tx.favoriteTransaction.count({ where: { ...scope, id } })
                if (!own) throw new NotFoundError('FAVORITE')
                throw conflict()
            }
            const favorite = await read(tx, scope, id)
            if (!favorite.available) throw conflict()
            if (favorite.categoryId !== null) {
                const category = await tx.category.updateMany({
                    where: { projectId, id: favorite.categoryId, archivedAt: null }, data: { archivedAt: null }
                })
                if (!category.count) throw conflict()
            }
            try {
                return await this.writePayment(tx, projectId, userId, favorite.cashboxId, {
                    kind: favorite.type, destination: null, description: favorite.description,
                    amount: amount ?? new Money(favorite.amount).get(), selection: normalize(favorite)
                })
            } catch (error) {
                if (error instanceof NotFoundError) throw conflict()
                throw error
            }
        })
        return leg
    }

    private async post(projectId: number, cashboxId: number, request: ParamsBetween | ParamsExternal, user: UserEntity, key?: string) {
        await this.projectService.authorize(projectId, user, 'transaction:create')
        const amount = new Money(request.amount).get()
        const authorId = user.getId()
        const destination = 'type' in request ? null : request.to
        const kind = 'type' in request ? request.type : 'transfer'
        const description = request.description ?? null
        if (description !== null && typeof description !== 'string') throw new AppError('INVALID_DESCRIPTION', 422)
        const selection = normalize(request)
        const command: unknown[] = [kind, projectId, cashboxId, destination, amount.toFixed(), description, request.tag?.id, request.tag?.title]
        // Keep fingerprints of legacy commands stable across deployment.
        if (selection.tagIds !== undefined || selection.categoryId !== undefined) command.push(selection)
        return this.execute(projectId, authorId, key, command, tx =>
            this.writePayment(tx, projectId, authorId, cashboxId, {
                destination, kind, amount, description, selection, tag: request.tag
            }))
    }

    private async writePayment(tx: PrismaTxClient, projectId: number, authorId: number, cashboxId: number,
        payment: {
            destination: number | null
            kind: 'income' | 'expense' | 'transfer'
            amount: Prisma.Decimal
            description: string | null
            selection: Selection
            tag?: ParamsExternal['tag']
        }) {
        const { destination, kind, amount, description, selection } = payment
        const ids = destination === null ? [cashboxId] : [cashboxId, destination]
        await this.lockAccounts(tx, projectId, ids)
        const classification = await resolveSelection(tx, projectId, selection)
        const tag = await this.getFirstTagOrCreate(tx, projectId, payment.tag)
        const legs: Leg[] = []
        for (const id of ids) {
            const type = kind === 'income' || id === destination ? 'income' : 'expense'
            legs.push(await this.write(tx, {
                cashboxId: id, amount, type, authorId, description,
                tagId: tag?.id ?? null, ...classification
            }))
        }
        await tx.transfer.create({ data: {
            expenseId: legs.find(leg => leg.type === 'expense')?.id,
            incomeId: legs.find(leg => leg.type === 'income')?.id
        } })
        return legs
    }

    async cancelTransaction(transactionId: number, user: UserEntity, cashboxId: number, projectId: number, key?: string) {
        await this.projectService.authorize(projectId, user, 'transaction:delete')
        if (!transactionId || !cashboxId) throw new NotFoundError('TRANSACTION')
        return this.execute(projectId, user.getId(), key, ['cancel', projectId, cashboxId, transactionId], async tx => {
            const match = { id: transactionId, cashboxId, cashbox: { projectId } }
            const transfer = await tx.transfer.findFirst({
                where: { OR: [{ income: match }, { expense: match }] },
                select: { id: true }
            })
            if (!transfer) throw new NotFoundError('TRANSFER')
            const claimed = await tx.transfer.updateMany({
                where: { id: transfer.id, cancelAt: null, cancelExpenseId: null, cancelIncomeId: null },
                data: { cancelAt: new Date() }
            })
            if (!claimed.count) throw new AlreadyCanceledError()
            const current = await tx.transfer.findUniqueOrThrow({
                where: { id: transfer.id }, include: { expense: true, income: true }
            })
            const original = [current.expense, current.income].filter((leg): leg is Transaction => leg !== null)
            await this.lockAccounts(tx, projectId, original.map(leg => leg.cashboxId))
            const legs: Leg[] = []
            for (const entry of original) {
                const { amount, type, cashboxId, tagId, categoryId, extraTagSetId, description, authorId } = entry
                legs.push(await this.write(tx, {
                    amount, cashboxId, tagId, categoryId, extraTagSetId, description, authorId,
                    type: type === 'expense' ? 'income' : 'expense'
                }))
            }
            await tx.transfer.update({ where: { id: transfer.id }, data: {
                cancelExpenseId: legs.find(leg => leg.type === 'income')?.id,
                cancelIncomeId: legs.find(leg => leg.type === 'expense')?.id
            } })
            return legs
        })
    }

    private async lockAccounts(tx: PrismaTxClient, projectId: number, ids: number[]) {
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

    private async write(tx: PrismaTxClient, data: Pick<Transaction, 'amount'|'type'|'authorId'|'cashboxId'|'description'|'tagId'> & Partial<Pick<Transaction, 'categoryId' | 'extraTagSetId'>>) {
        const balance = data.type === 'income' ? { increment: data.amount } : { decrement: data.amount }
        await tx.cashbox.update({ where: { id: data.cashboxId }, data: { balance } })
        return tx.transaction.create({ data, include: { tag: true } })
    }

    private async execute(projectId: number, authorId: number, key: string | undefined, command: unknown[], action: (tx: PrismaTxClient) => Promise<Leg[]>) {
        if (key !== undefined && !/^[!-~]{1,128}$/.test(key)) throw new AppError('INVALID_KEY', 422)
        // A space cannot appear in a validated external key.
        if (command[0] === 'favorite') key = 'favorite ' + key
        const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex')
        return db.$transaction(async tx => {
            if (key) {
                const scope = JSON.stringify([authorId, key])
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`
                const record = await tx.ledgerRequest.findUnique({ where: { authorId_key: { authorId, key } } })
                if (record && record.expiresAt.getTime() > Date.now()) {
                    if (record.fingerprint !== fingerprint) throw new AppError('IDEMPOTENCY_CONFLICT', 409, 'Different command')
                    return JSON.parse(record.result) as Leg[]
                }
            }
            const legs = await action(tx)
            if (key) {
                const data = { fingerprint, result: JSON.stringify(legs), expiresAt: new Date(Date.now() + retention) }
                await tx.ledgerRequest.upsert({ where: { authorId_key: { authorId, key } }, create: { authorId, key, ...data }, update: data })
            }
            await tx.balanceEvent.createMany({ data: legs.map(leg => ({ projectId, cashboxId: leg.cashboxId })) })
            return legs
        })
    }

    private async getFirstTagOrCreate(tx: PrismaTxClient, projectId: number, tag?: TransactionTag) {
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
