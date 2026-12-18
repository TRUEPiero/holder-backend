import type { BudgetDeliveryState, PrismaClient } from '@prisma/client'
import type { Tx } from '../repository'

export class ConflictRepository {
    constructor(private readonly db: PrismaClient) {}

    async pending(now: Date) {
        const recovered = await this.db.budgetConflict.updateMany({
            where: { state: 'sending', nextAt: { lte: now } }, data: { state: 'unknown', token: null }
        })
        if (recovered.count) console.warn('[schedule] unknown', recovered.count)
        return this.db.budgetConflict.findMany({
            where: { state: 'pending', nextAt: { lte: now } }, take: 25,
            orderBy: [{ nextAt: 'asc' }, { runId: 'asc' }], select: { runId: true }
        })
    }

    async claim(tx: Tx, runId: number, now: Date) {
        const token = crypto.randomUUID()
        const result = await tx.budgetConflict.updateMany({
            where: { runId, state: 'pending', nextAt: { lte: now } },
            data: { token, state: 'sending', attempts: { increment: 1 }, nextAt: new Date(+now + 120000) }
        })
        if (!result.count) return
        const { run, attempts } = await tx.budgetConflict.findUniqueOrThrow({
            where: { runId }, include: { run: { include: { schedule: true } } }
        })
        const project = await tx.project.findFirst({
            where: { id: run.schedule.projectId, archivedAt: null },
            select: { title: true, owner: { select: {
                telegramId: true, settings: { where: { setting: { code: 'locale' } }, select: { value: true } }
            } } }
        })
        return { token, run, project, attempts }
    }

    finish(runId: number, token: string, state: BudgetDeliveryState, nextAt: Date) {
        return this.db.budgetConflict.updateMany({
            where: { runId, token, state: 'sending' }, data: { state, token: null, nextAt }
        })
    }
}
