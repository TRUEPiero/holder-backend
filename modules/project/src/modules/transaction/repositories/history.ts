import { classification, classificationInclude } from '../classification/selection'
import type { PrismaClient, Prisma as Client } from '@prisma/client'
import { positiveInt } from '@common/limits'
import { AppError, InvalidFieldError } from '@common/errors'
import { TransactionEntity } from '../entities/Transaction'
import type { Query } from '../types'

const max = positiveInt('HISTORY_MAX', 200, 1000)
const size = positiveInt('HISTORY_SIZE', Math.min(50, max), max)

export function pageBoundary(cursor: string, scope: string) {
    try {
        const bytes = Buffer.from(cursor, 'base64url')
        if (bytes.toString('base64url') !== cursor) throw new Error('Malformed cursor')
        const values: unknown = JSON.parse(bytes.toString())
        if (!Array.isArray(values) || values.length !== 3) throw new Error('Malformed cursor')
        const [key, stamp, id] = values
        const date = new Date(stamp)
        if (key === scope && Number.isSafeInteger(id) && id > 0 && id <= 2147483647 && date.toISOString() === stamp) {
            return { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: id } }] }
        }
    } catch { /* malformed input */ }
    throw new AppError('INVALID_CURSOR', 422, 'Invalid cursor for this selection')
}

const linkedLeg = { select: { id: true, cashboxId: true } } as const
const leg = { select: {
    id: true, cashboxId: true, type: true, amount: true,
    cashbox: { select: { projectId: true, archivedAt: true } }
} } as const
const sides = { expense: leg, income: leg, cancelAt: true } as const
export const historyInclude = {
    ...classificationInclude,
    transferExpense: { select: { ...sides, cancelExpense: linkedLeg } },
    transferIncome: { select: { ...sides, cancelIncome: linkedLeg } },
    cancelTransferExpense: { select: sides },
    cancelTransferIncome: { select: sides }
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

type Row = Client.TransactionGetPayload<{ include: typeof historyInclude }>

function operationKind(coherent: boolean, reversed: boolean, expense: boolean, income: boolean) {
    if (!coherent) return 'unknown'
    if (reversed) return 'compensation'
    if (expense && income) return 'transfer'
    return expense ? 'expense' : 'income'
}

export function historyRow(row: Row, projectId: number, canCreate: boolean) {
    const link = row.transferExpense ?? row.transferIncome ?? row.cancelTransferExpense ?? row.cancelTransferIncome
    const from = link?.expense
    const to = link?.income
    const status = cancellation(row)
    const reversed = !!(row.cancelTransferExpense || row.cancelTransferIncome)
    const origin = status.originalId ?? row.id
    const links = [row.transferExpense, row.transferIncome, row.cancelTransferExpense, row.cancelTransferIncome]
    const coherent = link && links.filter(Boolean).length === 1 && (!reversed || status.originalId !== null) &&
        (from?.id === origin || to?.id === origin) &&
        (!from || (from.type === 'expense' && from.cashbox.projectId === projectId && from.amount.eq(row.amount))) &&
        (!to || (to.type === 'income' && to.cashbox.projectId === projectId && to.amount.eq(row.amount))) &&
        from?.cashboxId !== to?.cashboxId
    const kind = operationKind(!!coherent, reversed, !!from, !!to)
    const source = coherent ? (reversed ? to : from)?.cashboxId : row.type === 'expense' ? row.cashboxId : null
    const destination = coherent ? (reversed ? from : to)?.cashboxId : row.type === 'income' ? row.cashboxId : null
    const selection = classification(row, projectId)
    const complete = (!row.categoryId || (selection.category && !selection.category.archived)) &&
        (!row.tagId || row.tag?.projectId === projectId) &&
        (!row.extraTagSetId || (row.extraTagSet?.projectId === projectId &&
            row.extraTagSet.members.every(member => member.tag.projectId === projectId)))
    const canRepeat = !!(canCreate && coherent && !reversed && !link.cancelAt && status.cancellationStatus === 'active' &&
        !from?.cashbox.archivedAt && !to?.cashbox.archivedAt && complete && row.amount.gt(0) && row.amount.lt('1e35') &&
        (kind !== 'transfer' || (!row.categoryId && !row.tagId && !row.extraTagSetId)))
    const visible = row.tag && row.tag.projectId !== projectId ? { ...row, tag: null, tagId: null } : row
    return {
        ...new TransactionEntity(visible).response(), ...status, classification: selection,
        operationKind: kind,
        sourceCashboxId: source ?? null, destinationCashboxId: destination ?? null,
        amountExact: row.amount.toFixed(), canRepeat
    } as const
}

export class HistoryRepository {
    constructor(private readonly db: PrismaClient) {}

    async history(projectId: number, cashboxId: number, query: Query, canCreate = false, tx: Client.TransactionClient = this.db) {
        const { start, end, tag, cursor } = query
        const scope = JSON.stringify([projectId, cashboxId, start, end, tag])
        const paged = query.paged || query.limit !== undefined || cursor !== undefined
        const limit = query.limit ?? size
        if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new InvalidFieldError('limit')
        const rows = await tx.transaction.findMany({
            where: {
                cashboxId, cashbox: { projectId }, tagId: tag,
                createdAt: { gte: start, lte: end },
                ...(cursor !== undefined ? pageBoundary(cursor, scope) : {})
            },
            include: historyInclude,
            ...(paged ? { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: limit + 1 } : {})
        })
        const more = paged && rows.length > limit
        if (more) rows.pop()
        const last = rows.at(-1)
        const nextCursor = more && last
            ? Buffer.from(JSON.stringify([scope, last.createdAt, last.id])).toString('base64url') : null
        return { data: rows.map(row => historyRow(row, projectId, canCreate)), ...(paged ? { nextCursor } : {}) }
    }
}
