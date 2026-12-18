import { classification, classificationInclude } from '../classification/selection'
import type { PrismaClient, Prisma as Client } from '@prisma/client'
import { positiveInt } from '@common/limits'
import { InvalidFieldError } from '@common/errors'
import { TransactionEntity } from '../entities/Transaction'
import type { Query } from '../types'

const max = positiveInt('HISTORY_MAX', 200, 1000)
const size = positiveInt('HISTORY_SIZE', Math.min(50, max), max)

function decode(cursor: string, scope: string) {
    try {
        const [key, stamp, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString())
        const date = new Date(stamp)
        if (key === scope && Number.isSafeInteger(id) && id > 0 && id <= 2147483647 && date.toISOString() === stamp) {
            return { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: id } }] }
        }
    } catch { /* malformed input */ }
    throw new InvalidFieldError('cursor')
}

const linkedLeg = { select: { id: true, cashboxId: true } } as const
const historyInclude = {
    ...classificationInclude,
    transferExpense: { select: { cancelExpense: linkedLeg } },
    transferIncome: { select: { cancelIncome: linkedLeg } },
    cancelTransferExpense: { select: { expense: linkedLeg } },
    cancelTransferIncome: { select: { income: linkedLeg } }
} satisfies Client.TransactionInclude

function cancellation(row: Client.TransactionGetPayload<{ include: typeof historyInclude }>) {
    // The relation names refer to the original leg, even when its reversal has the opposite type.
    const original = row.cancelTransferExpense?.expense ?? row.cancelTransferIncome?.income
    const compensation = row.transferExpense?.cancelExpense ?? row.transferIncome?.cancelIncome
    const originalId = original?.cashboxId === row.cashboxId ? original.id : null
    const compensationId = compensation?.cashboxId === row.cashboxId ? compensation.id : null
    const cancellationStatus = originalId ? 'compensation' : compensationId ? 'cancelled' : 'active'
    return { cancellationStatus, originalId, compensationId } as const
}

export class HistoryRepository {
    constructor(private readonly db: PrismaClient) {}

    async history(projectId: number, cashboxId: number, query: Query, tx: Client.TransactionClient = this.db) {
        const { start, end, tag, cursor } = query
        const scope = JSON.stringify([projectId, cashboxId, start, end, tag])
        const paged = query.paged || query.limit !== undefined || cursor !== undefined
        const limit = query.limit ?? size
        if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new InvalidFieldError('limit')
        const rows = await tx.transaction.findMany({
            where: {
                cashboxId, cashbox: { projectId }, tagId: tag,
                createdAt: { gte: start, lte: end },
                ...(cursor !== undefined ? decode(cursor, scope) : {})
            },
            include: historyInclude,
            ...(paged ? { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: limit + 1 } : {})
        })
        const more = paged && rows.length > limit
        if (more) rows.pop()
        const last = rows.at(-1)
        const nextCursor = more && last
            ? Buffer.from(JSON.stringify([scope, last.createdAt, last.id])).toString('base64url') : null
        return { data: rows.map(row => ({
            ...new TransactionEntity(row).response(), ...cancellation(row), classification: classification(row, projectId)
        })), ...(paged ? { nextCursor } : {}) }
    }
}
