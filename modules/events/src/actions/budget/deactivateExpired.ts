import type { Prisma } from '@prisma/client'
import type { EventHandler } from '../../interfaces'

export class deactivateExpiredEvent implements EventHandler {
    async execute(tx: Prisma.TransactionClient) {
        const now = new Date()
        await tx.cashboxBudget.updateMany({
            where: { isActive: true, startDate: { lt: now }, endDate: { lt: now } },
            data: { isActive: false }
        })
    }
}
