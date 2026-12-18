import type { Transactions } from '../../../../../../src/repositories/transactions'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { SummaryAccess } from '../summary/access'
import type { Analytics, AnalyticsFilter } from './contract'
import type * as queries from './repository'

export class FinancialAnalyticsService {
    constructor(
        private readonly transactions: Transactions,
        private readonly access: SummaryAccess,
        private readonly repo: typeof queries
    ) {}

    async get(actor: UserEntity, filter: AnalyticsFilter): Promise<Analytics> {
        return this.transactions.run(async tx => {
            await this.access.authorize(tx, actor, filter)
            const { comparison, metrics } = await this.repo.spending(tx, filter)
            return {
                projectId: filter.projectId,
                start: filter.start.toISOString(),
                end: filter.end.toISOString(),
                comparison,
                metrics,
                dailyBalances: await this.repo.dailyBalances(tx, filter)
            }
        }, { isolationLevel: 'RepeatableRead' })
    }
}
