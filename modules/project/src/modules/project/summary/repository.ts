import { createHash } from 'node:crypto'
import { NotFoundError } from '@common/errors'
import { historyInclude, historyRow, pageBoundary } from '../../transaction/repositories/history'
import { Prisma } from '@prisma/client'
import type { Summary, SummaryFilter } from './contract'

// 65 digits per amount plus room for summing all accounts. Keep global precision unchanged.
const Decimal = Prisma.Decimal.clone({ precision: 80 })
type Client = Prisma.TransactionClient
type Balances = Pick<Summary, 'balance' | 'cashboxes'>
type Turnover = Pick<Summary, 'income' | 'expense' | 'net' | 'operationCount' | 'expensesByTag' |
    'expensesByCategory' | 'expensesByAllTags'>

export async function expenses(tx: Client, filter: ReturnType<typeof import('./contract').parseExpenses>,
    userId: number, canCreate: boolean) {
    const { projectId, tagId, start, end, cursor, limit } = filter
    if (tagId !== null && !await tx.transactionTag.findFirst({ where: { id: tagId, projectId }, select: { id: true } }))
        throw new NotFoundError('TAG')
    const scope = createHash('sha256').update(JSON.stringify([
        userId, projectId, start, end, filter.cashboxIds?.slice().sort(), tagId
    ])).digest('base64url')
    const where: Prisma.TransactionWhereInput = {
        cashbox: selectedAccounts(filter), createdAt: { gte: start, lte: end },
        AND: [externalExpense, tagId === null
            ? { OR: [{ tagId: null }, { tag: { projectId: { not: projectId } } }] }
            : { tagId }]
    }
    const rows = await tx.transaction.findMany({
        where: { ...where, ...(cursor ? pageBoundary(cursor, scope) : {}) },
        include: historyInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1
    })
    const totals = await tx.transaction.groupBy({ by: ['type'], where, _sum: { amount: true }, _count: true })
    let total = new Decimal(0)
    let count = 0
    for (const group of totals) {
        const amount = new Decimal(group._sum.amount ?? 0)
        total = total.plus(group.type === 'expense' ? amount : amount.negated())
        count += group._count
    }
    const more = rows.length > limit
    if (more) rows.pop()
    const last = rows.at(-1)
    return {
        data: rows.map(row => ({
            ...historyRow(row, projectId, canCreate),
            signedExpense: (row.type === 'expense' ? row.amount : row.amount.negated()).toFixed()
        })),
        tagId, count, total: total.toFixed(),
        nextCursor: more && last ? Buffer.from(JSON.stringify([scope, last.createdAt, last.id])).toString('base64url') : null
    }
}

export function selectedAccounts({ projectId, cashboxIds }: SummaryFilter): Prisma.CashboxWhereInput {
    return { projectId, id: cashboxIds ? { in: cashboxIds } : undefined }
}

export async function balancesAtEnd(tx: Client, filter: SummaryFilter): Promise<Balances> {
    const where = {
        ...selectedAccounts(filter),
        createdAt: { lte: filter.end },
        OR: [{ archivedAt: null }, { archivedAt: { gt: filter.end } }]
    }
    const accounts = await tx.cashbox.findMany({
        where,
        select: { id: true, title: true, balance: true },
        orderBy: { id: 'asc' }
    })
    const movements = await tx.transaction.groupBy({
        by: ['cashboxId', 'type'],
        where: { cashbox: where, createdAt: { gt: filter.end } },
        _sum: { amount: true }
    })

    // Undo later movements, including internal transfers and reversals.
    const adjustments = new Map<number, Prisma.Decimal>()
    for (const { cashboxId, type, _sum } of movements) {
        const previous = adjustments.get(cashboxId) ?? new Decimal(0)
        const amount = _sum.amount ?? 0
        adjustments.set(cashboxId, type === 'income' ? previous.minus(amount) : previous.plus(amount))
    }

    let total = new Decimal(0)
    const cashboxes = accounts.map(({ id, title, balance }) => {
        const historical = new Decimal(balance).plus(adjustments.get(id) ?? 0)
        total = total.plus(historical)
        return { id, title, balance: historical.toFixed() }
    })
    return { balance: total.toFixed(), cashboxes }
}

// External payments have only one leg. Reversals belong to the original category.
// Older entries without a transfer are ordinary income or expense.
export const externalIncome: Prisma.TransactionWhereInput = {
    OR: [
        { type: 'income', cancelTransferExpense: null, transferIncome: null },
        { transferIncome: { expenseId: null } },
        { cancelTransferIncome: { expenseId: null } }
    ]
}

export const externalExpense: Prisma.TransactionWhereInput = {
    OR: [
        { type: 'expense', cancelTransferIncome: null, transferExpense: null },
        { transferExpense: { incomeId: null } },
        { cancelTransferExpense: { incomeId: null } }
    ]
}

async function expenseGroups(tx: Client, projectId: number, amounts: Map<number | null, Prisma.Decimal>) {
    const ids = [...amounts.keys()].filter(id => id !== null)
    const tags = await tx.transactionTag.findMany({
        where: { projectId, id: { in: ids } },
        select: { id: true, title: true }
    })
    const groups: Summary['expensesByTag'] = []
    const titles = new Map(tags.map(tag => [tag.id, tag.title]))
    let untagged = amounts.get(null)
    for (const [tagId, amount] of amounts) {
        if (tagId === null) continue
        const title = titles.get(tagId)
        if (title === undefined) {
            untagged = amount.plus(untagged ?? 0)
        } else {
            groups.push({ tagId, title, amount: amount.toFixed() })
        }
    }
    if (untagged) groups.push({ tagId: null, title: null, amount: untagged.toFixed() })
    return groups
}

type Amounts = Map<number | null, Prisma.Decimal>

function addAmount(target: Amounts, id: number | null, amount: Prisma.Decimal) {
    target.set(id, amount.plus(target.get(id) ?? 0))
}

export async function categoryGroups(tx: Client, projectId: number, where: Prisma.TransactionWhereInput) {
    const rows = await tx.transaction.groupBy({
        by: ['categoryId', 'type'], where, _sum: { amount: true }, orderBy: { categoryId: 'asc' }
    })
    const totals: Amounts = new Map()
    for (const row of rows) {
        const amount = new Decimal(row._sum.amount ?? 0)
        addAmount(totals, row.categoryId, row.type === 'expense' ? amount : amount.negated())
    }
    const categories = await tx.category.findMany({
        where: { projectId, id: { in: [...totals.keys()].filter(id => id !== null) } },
        select: { id: true, title: true, parentId: true }
    })
    const lookup = new Map(categories.map(item => [item.id, item]))
    return [...totals].map(([categoryId, amount]) => {
        const category = categoryId === null ? null : lookup.get(categoryId)
        if (categoryId !== null && !category) throw new Error('Invalid category scope')
        return { categoryId, title: category?.title ?? null, parentId: category?.parentId ?? null, amount: amount.toFixed() }
    })
}

async function allTagGroups(tx: Client, projectId: number, where: Prisma.TransactionWhereInput, first: Amounts) {
    // Each additional tag receives the full signed amount. Never add it to the ledger total.
    const amounts = new Map(first)
    const batchSize = 500
    let afterId = 0
    while (true) {
        const sets = await tx.tagSet.findMany({
            where: { projectId, id: { gt: afterId }, transactions: { some: where } },
            orderBy: { id: 'asc' }, take: batchSize,
            select: { id: true, members: { select: { tagId: true } } }
        })
        if (!sets.length) break
        const members = new Map(sets.map(set => [set.id, set.members]))
        const rows = await tx.transaction.groupBy({
            by: ['extraTagSetId', 'type'],
            where: { ...where, extraTagSetId: { in: sets.map(set => set.id) } },
            _sum: { amount: true }
        })
        for (const row of rows) {
            if (row.extraTagSetId === null) continue
            const amount = new Decimal(row._sum.amount ?? 0)
            const signed = row.type === 'expense' ? amount : amount.negated()
            for (const member of members.get(row.extraTagSetId) ?? []) addAmount(amounts, member.tagId, signed)
        }
        if (sets.length < batchSize) break
        afterId = sets[sets.length - 1].id
    }
    const groups = await expenseGroups(tx, projectId, amounts)
    return groups.sort((a, b) => (a.tagId ?? Infinity) - (b.tagId ?? Infinity))
}

export async function incomeTotals(tx: Client, period: Prisma.TransactionWhereInput) {
    const incomes = await tx.transaction.groupBy({
        by: ['type'],
        where: { ...period, ...externalIncome },
        _sum: { amount: true },
        _count: true
    })
    let income = new Decimal(0)
    let count = 0
    for (const row of incomes) {
        const amount = row._sum.amount ?? 0
        income = row.type === 'income' ? income.plus(amount) : income.minus(amount)
        count += row._count
    }
    return { income, count }
}

export async function turnover(tx: Client, filter: SummaryFilter): Promise<Turnover> {
    const period = {
        cashbox: selectedAccounts(filter),
        createdAt: { gte: filter.start, lte: filter.end }
    }
    const { income, count } = await incomeTotals(tx, period)
    const expenses = await tx.transaction.groupBy({
        by: ['tagId', 'type'],
        where: { ...period, ...externalExpense },
        orderBy: { tagId: 'asc' },
        _sum: { amount: true },
        _count: true
    })

    const amounts = new Map<number | null, Prisma.Decimal>()
    let operationCount = count
    let expense = new Decimal(0)
    for (const row of expenses) {
        const amount = new Decimal(row._sum.amount ?? 0)
        const signed = row.type === 'expense' ? amount : amount.negated()
        amounts.set(row.tagId, signed.plus(amounts.get(row.tagId) ?? 0))
        expense = expense.plus(signed)
        operationCount += row._count
    }

    const where = { ...period, ...externalExpense }
    const classification = filter.includeClassification ? {
        expensesByCategory: await categoryGroups(tx, filter.projectId, where),
        expensesByAllTags: await allTagGroups(tx, filter.projectId, where, amounts)
    } : {}

    return {
        ...classification,
        income: income.toFixed(),
        expense: expense.toFixed(),
        net: income.minus(expense).toFixed(),
        operationCount,
        expensesByTag: await expenseGroups(tx, filter.projectId, amounts)
    }
}
