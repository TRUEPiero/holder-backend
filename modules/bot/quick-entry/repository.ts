import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient
export const pageSize = 8
const fields = { id: true, title: true }
const required = [
    { entity: 'project', setting: 'read' },
    { entity: 'cashbox', setting: 'read' },
    { entity: 'transaction', setting: 'create' }
] as const

export class EntryRepository {
    constructor(private readonly db: PrismaClient) {}

    projects(userId: number, after: number, tx: Tx = this.db) {
        return tx.project.findMany({
            where: {
                id: { gt: after }, archivedAt: null,
                OR: [
                    { ownerId: userId },
                    { members: { some: { userId, isDeleted: false, role: { name: 'owner' } } } },
                    { members: { some: {
                        userId, isDeleted: false,
                        role: { AND: required.map(permission => ({ permissions: { some: { permission } } })) }
                    } } }
                ]
            },
            select: fields, orderBy: { id: 'asc' }, take: pageSize + 1
        })
    }

    accounts(projectId: number, after: number, tx: Tx = this.db) {
        return tx.cashbox.findMany({
            where: { projectId, archivedAt: null, id: { gt: after } },
            select: fields, orderBy: { id: 'asc' }, take: pageSize + 1
        })
    }

    account(projectId: number, id: number, tx: Tx = this.db) {
        return tx.cashbox.findFirst({ where: { projectId, id, archivedAt: null }, select: fields })
    }
}
