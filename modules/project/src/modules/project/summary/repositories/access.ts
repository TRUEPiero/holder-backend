import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient

export class SummaryAccessRepository {
    project(tx: Tx, projectId: number, userId: number) {
        return tx.project.findFirst({
            where: { id: projectId, archivedAt: null },
            select: {
                ownerId: true,
                members: {
                    where: { userId: userId, isDeleted: false },
                    select: {
                        userId: true,
                        role: { select: {
                            name: true,
                            permissions: { select: { permission: true } }
                        } }
                    }
                }
            }
        })
    }

    countAccounts(tx: Tx, projectId: number, cashboxIds: number[]) {
        return tx.cashbox.count({ where: { projectId, id: { in: cashboxIds } } })
    }
}
