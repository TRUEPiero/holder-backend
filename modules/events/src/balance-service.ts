import type { BalanceRepository } from './repositories/balance'
import type { UserService } from '../../user/src/modules/user/services'
import type { CacheService } from '@services/CacheService'
import type { MonitoringService } from '../../project/src/modules/notification/services/monitoring'
import { positiveInt } from '@common/limits'
import type { BalanceEvent } from '@prisma/client'

const attempts = positiveInt('DELIVERY_ATTEMPTS', 5, 100)

export class BalanceService {
    constructor(
        private readonly repo: BalanceRepository,
        private readonly userService: UserService,
        private readonly cacheService: CacheService,
        private readonly monitoringService: MonitoringService
    ) {}

    private async deliver({ projectId, cashboxId }: BalanceEvent) {
        await this.cacheService.del('project:' + projectId)
        const account = await this.repo.owner(projectId, cashboxId)
        if (!account) return
        const owner = await this.userService.getById(account.project.ownerId)
        await this.monitoringService.checkBalance(cashboxId, owner, projectId)
    }

    async processBalance(id: number, send = this.deliver.bind(this)) {
        // nextAt doubles as a lease. An expired worker cannot acknowledge a newer claim.
        const [event] = await this.repo.claim(id, attempts)
        if (!event) return
        const where = { id, attempts: event.attempts, state: 'pending' }
        try {
            await send(event)
        } catch {
            const delay = Math.min(3600, 2 ** event.attempts)
            await this.repo.retry(where, event, attempts, delay)
            console.warn('[balance] failed delivery', id, event.attempts)
            return
        }
        await this.repo.complete(where)
    }

    startBalanceWorker() {
        let lastCleanup = 0
        const poll = async () => {
            try {
                const now = new Date()
                if (Date.now() - lastCleanup > 60000) {
                    await this.repo.expireKeys(now)
                    await this.repo.failExpired(now, attempts)
                    lastCleanup = Date.now()
                }
                const batch = await this.repo.due(now)
                for (const { id } of batch) await this.processBalance(id)
            } catch { console.warn('[balance] polling failed') }
            finally { setTimeout(poll, 2000).unref() }
        }
        void poll()
    }
}
