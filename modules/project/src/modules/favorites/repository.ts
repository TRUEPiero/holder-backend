import type { Prisma, PrismaClient } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import type { fields, Scope } from './entity'
import type { PrismaTxClient as Tx } from '@shared-types/index'

type Data = Omit<ReturnType<typeof fields>, 'tagIds'>
type CreateKey = Scope & { createKey: string }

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

export class FavoriteRepository {
    constructor(private readonly db: PrismaClient) {}

    list(scope: Scope, afterId: number, limit: number, tx: Tx = this.db) {
        return tx.favoriteTransaction.findMany({
            where: { ...scope, deletedAt: null, id: { gt: afterId } }, orderBy: { id: 'asc' }, take: limit + 1, include
        })
    }

    findByKey(tx: Tx, where: CreateKey) {
        return tx.favoriteTransaction.findFirst({ where, include })
    }

    insert(tx: Tx, where: CreateKey, data: Data, fingerprint: string) {
        return tx.favoriteTransaction.createMany({ data: [{ ...where, ...data, fingerprint }], skipDuplicates: true })
    }

    createdId(tx: Tx, where: CreateKey) {
        return tx.favoriteTransaction.findFirstOrThrow({ where, select: { id: true } })
    }

    update(tx: Tx, scope: Scope, id: number, version: number, data: Data) {
        return tx.favoriteTransaction.updateMany({
            where: { ...scope, id, version, deletedAt: null }, data: { ...data, version: { increment: 1 } }
        })
    }

    clearTags(tx: Tx, pid: number, id: number) {
        return tx.favoriteTag.deleteMany({ where: { projectId: pid, favoriteId: id } })
    }

    remove(scope: Scope, id: number, version: number, tx: Tx = this.db) {
        return tx.favoriteTransaction.updateMany({
            where: { ...scope, id, version, deletedAt: null }, data: { deletedAt: new Date(), version: { increment: 1 } }
        })
    }

    async get(scope: Scope, id: number, tx: Tx = this.db) {
        const row = await tx.favoriteTransaction.findFirst({ where: { ...scope, id, deletedAt: null }, include })
        if (!row) throw new NotFoundError('FAVORITE')
        return card(row)
    }

    account(tx: Tx, projectId: number, cashboxId: number) {
        return tx.cashbox.findFirst({ where: { id: cashboxId, projectId }, select: { archivedAt: true } })
    }

    category(tx: Tx, projectId: number, categoryId: number) {
        return tx.category.findFirst({ where: { id: categoryId, projectId }, select: { archivedAt: true } })
    }

    countTags(tx: Tx, projectId: number, tagIds: number[]) {
        return tx.transactionTag.count({ where: { projectId, id: { in: tagIds } } })
    }

    async insertTags(tx: Tx, projectId: number, favoriteId: number, ids: number[]) {
        if (ids.length) await tx.favoriteTag.createMany({
            data: ids.map((tagId, position) => ({ projectId, favoriteId, tagId, position }))
        })
    }

    lock(tx: Tx, scope: Scope, id: number, version: number) {
        return tx.favoriteTransaction.updateMany({
            where: { ...scope, id, version, deletedAt: null }, data: { version }
        })
    }

    countOwned(tx: Tx, scope: Scope, id: number) {
        return tx.favoriteTransaction.count({ where: { ...scope, id } })
    }

    lockCategory(tx: Tx, projectId: number, id: number) {
        return tx.category.updateMany({
            where: { projectId, id, archivedAt: null }, data: { archivedAt: null }
        })
    }
}
