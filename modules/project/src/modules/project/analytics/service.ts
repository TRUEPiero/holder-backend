import type { PrismaClient } from '@prisma/client'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import { authorizeSummary } from '../summary/access'
import type { Analytics, AnalyticsFilter } from './contract'
import { dailyBalances, spending } from './repository'

export class FinancialAnalyticsService {
    constructor(private readonly db: PrismaClient) {}

    async get(actor: UserEntity, filter: AnalyticsFilter): Promise<Analytics> {
        return this.db.$transaction(async tx => {
            await authorizeSummary(tx, actor, filter)
            const { comparison, metrics } = await spending(tx, filter)
            return {
                projectId: filter.projectId,
                start: filter.start.toISOString(),
                end: filter.end.toISOString(),
                comparison,
                metrics,
                dailyBalances: await dailyBalances(tx, filter)
            }
        }, { isolationLevel: 'RepeatableRead' })
    }
}
