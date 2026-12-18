import type { Prisma } from '@prisma/client'
import { AppError, NotFoundError } from '@common/errors'
import { Money } from '../cashbox/entities/Money'
import { normalize } from '../transaction/classification/selection'

export type Scope = { projectId: number, userId: number }
export type Fields = {
    title: string
    amount: string
    type: 'income' | 'expense'
    cashboxId: number
    categoryId?: number | null
    description?: string | null
    tagIds?: number[]
}
type Tx = Prisma.TransactionClient

export function conflict() {
    return new AppError('FAVORITE_CONFLICT', 409, 'Refresh favorites before continuing')
}

export function invalid() {
    return new AppError('INVALID_FAVORITE', 422, 'Invalid favorite fields')
}

export function validateKey(key: string) {
    if (!key || !/^[!-~]{1,128}$/.test(key)) throw new AppError('INVALID_KEY', 422, 'Invalid Idempotency-Key')
}

export function fields(input: Fields) {
    const { type, cashboxId, description = null, categoryId = null, tagIds = [] } = input
    const title = input.title.trim()
    if (!title || [...title].length > 80 || (description && [...description].length > 500) ||
        !['income','expense'].includes(type) || typeof input.amount !== 'string' ||
        !Number.isInteger(cashboxId) || cashboxId <= 0 || cashboxId > 2147483647) throw invalid()
    normalize({ categoryId, tagIds })
    return { title, type, cashboxId, amount: new Money(input.amount).get().toFixed(), description, categoryId, tagIds }
}

export const include = {
    cashbox: { select: { archivedAt: true, title: true } },
    category: { select: { archivedAt: true, title: true } },
    tags: { orderBy: { position: 'asc' }, select: { tagId: true, tag: { select: { title: true } } } }
} satisfies Prisma.FavoriteTransactionInclude

export function card(row: Prisma.FavoriteTransactionGetPayload<{ include: typeof include }>) {
    const { id, version, title, type, amount, description, cashboxId, categoryId } = row
    const labels = { cashbox: row.cashbox.title, category: row.category?.title, tags: row.tags.map(t => t.tag.title) }
    return { id, version, title, type, amount: amount.toFixed(), description, cashboxId, categoryId,
        tagIds: row.tags.map(t => t.tagId), labels, available: !row.cashbox.archivedAt && !row.category?.archivedAt }
}

export async function read(tx: Pick<Tx, 'favoriteTransaction'>, scope: Scope, id: number) {
    const row = await tx.favoriteTransaction.findFirst({ where: { ...scope, id, deletedAt: null }, include })
    if (!row) throw new NotFoundError('FAVORITE')
    return card(row)
}

export async function checkLinks(tx: Tx, projectId: number, input: ReturnType<typeof fields>) {
    const { cashboxId, categoryId, tagIds } = input
    const box = await tx.cashbox.findFirst({ where: { id: cashboxId, projectId }, select: { archivedAt: true } })
    if (!box) throw new NotFoundError('CASHBOX')
    if (box.archivedAt) throw conflict()
    if (categoryId !== null) {
        const category = await tx.category.findFirst({ where: { id: categoryId, projectId }, select: { archivedAt: true } })
        if (!category) throw new NotFoundError('CATEGORY')
        if (category.archivedAt) throw conflict()
    }
    if (tagIds.length && await tx.transactionTag.count({ where: { projectId, id: { in: tagIds } } }) !== tagIds.length)
        throw new NotFoundError('TAG')
}

export async function insertTags(tx: Tx, projectId: number, favoriteId: number, ids: number[]) {
    if (ids.length) await tx.favoriteTag.createMany({
        data: ids.map((tagId, position) => ({ projectId, favoriteId, tagId, position }))
    })
}
