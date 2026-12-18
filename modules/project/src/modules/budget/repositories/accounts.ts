import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient

export class BudgetAccountRepository {
    constructor(private readonly db: PrismaClient) {}

    deactivateExpired(tx: Tx, now: Date) {
        return tx.cashboxBudget.updateMany({
            where: { isActive: true, startDate: { lt: now }, endDate: { lt: now } },
            data: { isActive: false }
        })
    }

    active(projectId: number, cashboxId: number, tx: Tx = this.db) {
        return tx.cashbox.findFirst({ where: { id: cashboxId, projectId, archivedAt: null }, select: { id: true } })
    }

    requireActive(projectId: number, cashboxId: number, tx: Tx = this.db) {
        return tx.cashbox.findFirstOrThrow({ where: { id: cashboxId, projectId, archivedAt: null } })
    }
}
