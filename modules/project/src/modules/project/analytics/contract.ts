import { t } from 'elysia'
import { AppError } from '@common/errors'
import { errorSchema } from '@schemas/error'
import { parseSummary, summarySchema } from '../summary/contract'

const change = {
    previous: t.String(),
    current: t.String(),
    delta: t.String(),
    changePercent: t.Nullable(t.String())
}

const report = t.Object({
    projectId: t.Integer(),
    start: t.String(),
    end: t.String(),
    comparison: t.Object({
        start: t.String(),
        end: t.String(),
        expense: t.Object(change),
        categories: t.Array(t.Object({
            ...change,
            categoryId: t.Nullable(t.Integer()),
            parentId: t.Nullable(t.Integer()),
            title: t.Nullable(t.String())
        }))
    }),
    dailyBalances: t.Array(t.Object({
        date: t.String(),
        asOf: t.String(),
        balance: t.String(),
        cashboxes: t.Array(t.Object({ id: t.Integer(), title: t.String(), balance: t.String() }))
    })),
    metrics: t.Object({
        averageCheck: t.Nullable(t.String()),
        dailyExpense: t.String(),
        savingsRatePercent: t.Nullable(t.String())
    })
})

const { start, end, cashboxIds } = summarySchema.query.properties
export const analyticsSchema = {
    params: summarySchema.params,
    query: t.Object({
        start, end, cashboxIds,
        compareStart: t.Optional(t.String({ description: 'Начало базы сравнения включительно, RFC 3339' })),
        compareEnd: t.Optional(t.String({ description: 'Конец базы сравнения включительно, RFC 3339' }))
    }),
    response: { 200: t.Object({ data: report }), ...errorSchema },
    detail: { tags: ['Проекты'], description: 'Сравнение расходов, остатки за 1–366 дат UTC и финансовые показатели' }
}

export type Analytics = typeof report.static
const dayMs = 86_400_000

function comparisonPeriod(pid: string, from: Date, to: Date, query: typeof analyticsSchema.query.static) {
    const { compareStart, compareEnd } = query
    if (compareStart !== undefined || compareEnd !== undefined) {
        if (compareStart === undefined || compareEnd === undefined)
            throw new AppError('VALIDATION_ERROR', 422, 'Both comparison dates are required')
        const period = parseSummary(pid, { start: compareStart, end: compareEnd })
        return { start: period.start, end: period.end }
    }

    const duration = to.getTime() - from.getTime() + 1
    const start = new Date(from.getTime() - duration)
    if (start.getUTCFullYear() < 0) throw new AppError('VALIDATION_ERROR', 422, 'Comparison date out of range')
    return { start, end: new Date(from.getTime() - 1) }
}

export function parseAnalytics(pid: string, query: typeof analyticsSchema.query.static) {
    const current = parseSummary(pid, query)
    const first = Math.floor(current.start.getTime() / dayMs)
    const last = Math.floor(current.end.getTime() / dayMs)
    if (last - first >= 366) throw new AppError('VALIDATION_ERROR', 422, 'Maximum 366 UTC dates')
    const previous = comparisonPeriod(pid, current.start, current.end, query)
    const points = Array.from({ length: last - first + 1 }, (_, index) =>
        new Date(Math.min((first + index + 1) * dayMs - 1, current.end.getTime())))
    return { ...current, previous, points }
}

export type AnalyticsFilter = ReturnType<typeof parseAnalytics>
