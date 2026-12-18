import type { Prisma, PrismaClient } from '@prisma/client'
import type { Page } from '../classification/catalog'

type Tx = Prisma.TransactionClient

function pageOptions(projectId: number, { limit = 50, afterId = 0 }: Page) {
    return { where: { projectId, id: { gt: afterId } }, take: limit + 1, orderBy: { id: 'asc' } as const }
}

export class CatalogRepository {
    constructor(private readonly db: PrismaClient) {}

    categories(projectId: number, query: Page, tx: Tx = this.db) {
        const options = pageOptions(projectId, query)
        return tx.category.findMany({
            ...options, where: { ...options.where, archivedAt: null }
        })
    }

    parent(tx: Tx, projectId: number, parentId: number) {
        return tx.category.findFirst({ where: { projectId, id: parentId } })
    }

    create(tx: Tx, projectId: number, title: string, parentId: number | null) {
        return tx.category.create({ data: { projectId, title, parentId } })
    }

    category(tx: Tx, projectId: number, id: number) {
        return tx.category.findFirst({ where: { projectId, id } })
    }

    activeChild(tx: Tx, projectId: number, id: number) {
        return tx.category.findFirst({ where: { projectId, parentId: id, archivedAt: null } })
    }

    update(tx: Tx, projectId: number, id: number, data: { title: string } | { archivedAt: Date }) {
        return tx.category.update({ where: { id, projectId }, data })
    }

    tags(projectId: number, query: Page, tx: Tx = this.db) {
        return tx.transactionTag.findMany({
            ...pageOptions(projectId, query), select: { id: true, title: true }
        })
    }

    tag(projectId: number, title: string, tx: Tx = this.db) {
        return tx.transactionTag.upsert({
            where: { projectId_title: { projectId, title } },
            create: { projectId, title }, update: { title }, select: { id: true, title: true }
        })
    }
}
