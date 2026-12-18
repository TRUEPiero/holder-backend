import type { PrismaClient, Prisma as Client } from '@prisma/client'
import { Prisma, type TransactionType } from '@prisma/client'
import type { Query } from '../types'

type Group = {
    type: TransactionType
    id: number | null
    title: string
    amount: string
    transactions: {id: number, tagId: number | null, description: string | null, amount: string}[]
}

// Keep audit history intact. A reversal affects its original category at its posting date.
function external(projectId: number, cashboxId: number, period: Query) {
    return Prisma.sql`
        SELECT t.id, t.tag_id, t.description, t."createdAt",
            CASE WHEN r."cancelExpenseId" = t.id THEN 'expense'
                 WHEN r."cancelIncomeId" = t.id THEN 'income'
                 ELSE t.type::text END AS kind,
            CASE WHEN r.id IS NULL THEN t.amount ELSE -t.amount END AS amount
        FROM "transaction" t
        JOIN cashbox c ON c.id=t.cashbox_id
        LEFT JOIN transfer f ON f."incomeId"=t.id OR f."expenseId"=t.id
        LEFT JOIN transfer r ON r."cancelExpenseId"=t.id OR r."cancelIncomeId"=t.id
        WHERE c.project_id=${projectId} AND c.id=${cashboxId}
          AND (f."incomeId" IS NULL OR f."expenseId" IS NULL)
          AND (r."incomeId" IS NULL OR r."expenseId" IS NULL)
          ${period.start ? Prisma.sql`AND t."createdAt">=${period.start}` : Prisma.empty}
          ${period.end ? Prisma.sql`AND t."createdAt"<=${period.end}` : Prisma.empty}
    `
}

export class ReportRepository {
    constructor(private readonly db: PrismaClient) {}

    async grouped(projectId: number, cashboxId: number, period: Query, tx: Client.TransactionClient = this.db) {
        const rows = await tx.$queryRaw<Group[]>`
            WITH entries AS (${external(projectId, cashboxId, period)})
            SELECT e.kind AS type, g.id, coalesce(g.title,'other') AS title, trim_scale(sum(e.amount))::text AS amount,
                json_agg(json_build_object('id',e.id,'tagId',e.tag_id,'description',e.description,
                    'amount', trim_scale(e.amount)::text) ORDER BY e."createdAt",e.id) AS transactions
            FROM entries e LEFT JOIN transaction_tag g ON g.id=e.tag_id AND g."projectId"=${projectId}
            GROUP BY e.kind,g.id ORDER BY g.id`
        const result: Record<TransactionType, Omit<Group, 'type'|'id'>[] > = { income: [], expense: [] }
        for (const { type, id, ...group } of rows) result[type].push({ ...group, ...(id === null ? {} : {id}) })
        return result
    }

    async spending(projectId: number, cashboxId: number, start: Date, end: Date, amount: Prisma.Decimal, tx: Client.TransactionClient = this.db) {
        const [row] = await tx.$queryRaw<{spent: string, remaining: string}[]>`
            WITH entries AS (${external(projectId, cashboxId, { start, end })})
            SELECT trim_scale(coalesce(sum(amount),0))::text AS spent,
                   trim_scale(${amount}::numeric-coalesce(sum(amount),0))::text AS remaining
            FROM entries WHERE kind='expense'`
        return row
    }
}
