import type { Transactions } from '../../../../../../src/repositories/transactions'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { Summary, SummaryFilter } from './contract'
import type { SummaryAccess } from './access'
import type * as queries from './repository'

export class ProjectSummaryService {
    constructor(
        private readonly transactions: Transactions,
        private readonly access: SummaryAccess,
        private readonly repo: typeof queries
    ) {}

    async get(actor: UserEntity, filter: SummaryFilter): Promise<Summary> {
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, filter)
            const balances = await this.repo.balancesAtEnd(tx, filter)
            const totals = await this.repo.turnover(tx, filter)
            const end = filter.end.toISOString()

            return {
                projectId: filter.projectId,
                start: filter.start.toISOString(),
                end,
                balanceAsOf: end,
                ...balances,
                ...totals
            }
        }, { isolationLevel: 'RepeatableRead' })
    }
}
