import db from '@common/prisma'
import { positiveInt } from '@common/limits'
import type { BalanceEvent } from '@prisma/client'
import { container } from '../../containers'

const attempts = positiveInt('DELIVERY_ATTEMPTS', 5, 100)

async function deliver({ projectId, cashboxId }: BalanceEvent) {
    await container.cacheService.del('project:' + projectId)
    const account = await db.cashbox.findFirst({
        where: { id: cashboxId, projectId, archivedAt: null, project: { archivedAt: null } },
        select: { project: { select: { ownerId: true } } }
    })
    if (!account) return
    const owner = await container.userService.getById(account.project.ownerId)
    await container.monitoringService.checkBalance(cashboxId, owner, projectId)
}

export async function processBalance(id: number, send = deliver) {
    // nextAt doubles as a lease. An expired worker cannot acknowledge a newer claim.
    const [event] = await db.balanceEvent.updateManyAndReturn({
        where: { id, state: 'pending', nextAt: { lte: new Date() }, attempts: { lt: attempts } },
        data: { attempts: { increment: 1 }, nextAt: new Date(Date.now() + 120000) }
    })
    if (!event) return
    const where = { id, attempts: event.attempts, state: 'pending' }
    try {
        await send(event)
    } catch {
        const delay = Math.min(3600, 2 ** event.attempts)
        await db.balanceEvent.updateMany({ where, data: {
            state: event.attempts >= attempts ? 'failed' : 'pending',
            nextAt: new Date(Date.now() + delay * 1000)
        } })
        console.warn('[balance] failed delivery', id, event.attempts)
        return
    }
    await db.balanceEvent.updateMany({ where, data: { state: 'done' } })
}

export function startBalanceWorker() {
    let lastCleanup = 0
    const poll = async () => {
        try {
            const now = new Date()
            if (Date.now() - lastCleanup > 60000) {
                await db.ledgerRequest.deleteMany({ where: { expiresAt: { lte: now } } })
                await db.balanceEvent.updateMany({
                    where: { state: 'pending', attempts: { gte: attempts }, nextAt: { lte: now } },
                    data: { state: 'failed' }
                })
                lastCleanup = Date.now()
            }
            const batch = await db.balanceEvent.findMany({
                where: { state: 'pending', nextAt: { lte: now } },
                orderBy: { nextAt: 'asc' }, take: 25, select: { id: true }
            })
            for (const { id } of batch) await processBalance(id)
        } catch { console.warn('[balance] polling failed') }
        finally { setTimeout(poll, 2000).unref() }
    }
    void poll()
}
