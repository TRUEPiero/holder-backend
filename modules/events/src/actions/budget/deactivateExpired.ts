import type { BudgetAccountRepository } from '../../../../project/src/modules/budget/repositories/accounts'
import type { Prisma } from '@prisma/client'
import type { EventHandler } from '../../interfaces'

export class DeactivateExpiredEvent implements EventHandler {
    constructor(private readonly repo: BudgetAccountRepository) {}

    async execute(tx: Prisma.TransactionClient) {
        const now = new Date()
        await this.repo.deactivateExpired(tx, now)
    }
}
