import { historyItem } from '../../transaction/schemas'
import { t } from 'elysia'
import { errorSchema } from '@schemas/error'
import { AppError } from '@common/errors'

const tagGroups = t.Array(t.Object({
    tagId: t.Nullable(t.Integer()),
    title: t.Nullable(t.String()),
    amount: t.String()
}))

const response = t.Object({
    projectId: t.Integer(),
    start: t.String(),
    end: t.String(),
    balanceAsOf: t.String(),
    balance: t.String(),
    cashboxes: t.Array(t.Object({ id: t.Integer(), title: t.String(), balance: t.String() })),
    income: t.String(),
    expense: t.String(),
    net: t.String(),
    operationCount: t.Integer(),
    expensesByTag: tagGroups,
    expensesByAllTags: t.Optional(tagGroups),
    expensesByCategory: t.Optional(t.Array(t.Object({
        categoryId: t.Nullable(t.Integer()),
        parentId: t.Nullable(t.Integer()),
        title: t.Nullable(t.String()),
        amount: t.String()
    })))
})

export type Summary = typeof response.static

export const summarySchema = {
    params: t.Object({ pid: t.String() }),
    query: t.Object({
        start: t.String({ description: 'Начало периода включительно, RFC 3339' }),
        end: t.String({ description: 'Момент расчёта остатка включительно, RFC 3339' }),
        includeClassification: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])),
        cashboxIds: t.Optional(t.String({ description: 'Уникальные ID счетов через запятую' }))
    }),
    response: { 200: t.Object({ data: response }), ...errorSchema },
    detail: { tags: ['Проекты'], description: 'Остатки на конец периода и внешние обороты' }
}

function invalid(field: string): never {
    throw new AppError('VALIDATION_ERROR', 422, 'Invalid ' + field)
}

function identifier(value: string, field: string) {
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) invalid(field)
    return Number(value)
}

export function timestamp(value: string, field: string) {
    const format = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i
    if (!format.test(value)) invalid(field)

    // Date silently moves February 30 into March. Check before applying the offset.
    const day = value.slice(0, 10)
    const calendar = new Date(day)
    if (isNaN(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) invalid(field)
    const date = new Date(value)
    if (isNaN(date.getTime())) invalid(field)
    return date
}

export function parseSummary(pid: string, query: typeof summarySchema.query.static) {
    const projectId = identifier(pid, 'pid')
    const start = timestamp(query.start, 'start')
    const end = timestamp(query.end, 'end')
    if (start > end || end.getTime() > Date.now()) invalid('end')

    const cashboxIds = query.cashboxIds?.split(',').map(id => identifier(id, 'cashboxIds'))
    if (cashboxIds && new Set(cashboxIds).size !== cashboxIds.length) invalid('cashboxIds')
    return { projectId, start, end, cashboxIds,
        ...(query.includeClassification === 'true' ? { includeClassification: true } : {})
    }
}

const { start, end, cashboxIds } = summarySchema.query.properties
export const expenseSchema = {
    params: summarySchema.params,
    query: t.Object({
        start, end, cashboxIds, tag: t.String(),
        limit: t.Optional(t.Integer({ minimum: 1, maximum: 200 })),
        cursor: t.Optional(t.String({ minLength: 1, maxLength: 512 }))
    }),
    response: {
        200: t.Object({
            data: t.Array(t.Object({ ...historyItem.properties, signedExpense: t.String() })),
            tagId: t.Nullable(t.Integer()), count: t.Integer(), total: t.String(), nextCursor: t.Nullable(t.String())
        }),
        ...errorSchema
    }
}
export function parseExpenses(pid: string, query: typeof expenseSchema.query.static) {
    return { ...parseSummary(pid, query), tagId: query.tag === 'none' ? null : identifier(query.tag, 'tag'),
        limit: query.limit ?? 50, cursor: query.cursor }
}

export type SummaryFilter = ReturnType<typeof parseSummary>
