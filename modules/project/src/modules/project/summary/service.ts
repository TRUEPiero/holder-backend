import type { PrismaClient } from '@prisma/client'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { Summary, SummaryFilter } from './contract'
import { authorizeSummary } from './access'
import { balancesAtEnd, turnover } from './repository'

export class ProjectSummaryService {
    constructor(private readonly db: PrismaClient) {}

    async get(actor: UserEntity, filter: SummaryFilter): Promise<Summary> {
        return this.db.$transaction(async tx => {
            await authorizeSummary(tx, actor, filter)
            const balances = await balancesAtEnd(tx, filter)
            const totals = await turnover(tx, filter)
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
