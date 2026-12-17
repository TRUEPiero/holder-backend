import { Prisma } from '@prisma/client'
import type { Summary, SummaryFilter } from './contract'

// 65 digits per amount plus room for summing all accounts. Keep global precision unchanged.
const Decimal = Prisma.Decimal.clone({ precision: 80 })
type Client = Prisma.TransactionClient
type Balances = Pick<Summary, 'balance' | 'cashboxes'>
type Turnover = Pick<Summary, 'income' | 'expense' | 'net' | 'operationCount' | 'expensesByTag'>

function selectedAccounts({ projectId, cashboxIds }: SummaryFilter): Prisma.CashboxWhereInput {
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
const externalIncome: Prisma.TransactionWhereInput = {
    OR: [
        { type: 'income', cancelTransferExpense: null, transferIncome: null },
        { transferIncome: { expenseId: null } },
        { cancelTransferIncome: { expenseId: null } }
    ]
}

const externalExpense: Prisma.TransactionWhereInput = {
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

export async function turnover(tx: Client, filter: SummaryFilter): Promise<Turnover> {
    const period = {
        cashbox: selectedAccounts(filter),
        createdAt: { gte: filter.start, lte: filter.end }
    }
    const incomes = await tx.transaction.groupBy({
        by: ['type'],
        where: { ...period, ...externalIncome },
        _sum: { amount: true },
        _count: true
    })
    const expenses = await tx.transaction.groupBy({
        by: ['tagId', 'type'],
        where: { ...period, ...externalExpense },
        orderBy: { tagId: 'asc' },
        _sum: { amount: true },
        _count: true
    })

    const amounts = new Map<number | null, Prisma.Decimal>()
    let operationCount = 0
    let income = new Decimal(0)
    let expense = new Decimal(0)
    for (const row of incomes) {
        const amount = row._sum.amount ?? 0
        income = row.type === 'income' ? income.plus(amount) : income.minus(amount)
        operationCount += row._count
    }
    for (const row of expenses) {
        const amount = new Decimal(row._sum.amount ?? 0)
        const signed = row.type === 'expense' ? amount : amount.negated()
        amounts.set(row.tagId, signed.plus(amounts.get(row.tagId) ?? 0))
        expense = expense.plus(signed)
        operationCount += row._count
    }

    return {
        income: income.toFixed(),
        expense: expense.toFixed(),
        net: income.minus(expense).toFixed(),
        operationCount,
        expensesByTag: await expenseGroups(tx, filter.projectId, amounts)
    }
}
