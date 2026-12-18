import { Prisma } from '@prisma/client'
import type { Summary } from '../summary/contract'

// Multiplication and division need extra precision before rounding the final ratio.
const Decimal = Prisma.Decimal.clone({ precision: 160 })
type Category = NonNullable<Summary['expensesByCategory']>[number]

function rounded(value: Prisma.Decimal) {
    return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed()
}

function change(previous: Prisma.Decimal, current: Prisma.Decimal) {
    const delta = current.minus(previous)
    return {
        previous: previous.toFixed(),
        current: current.toFixed(),
        delta: delta.toFixed(),
        changePercent: previous.gt(0) ? rounded(delta.times(100).div(previous)) : null
    }
}

function total(groups: Category[]) {
    return groups.reduce((sum, group) => sum.plus(group.amount), new Decimal(0))
}

export function compareExpenses(previous: Category[], current: Category[]) {
    const before = new Map(previous.map(group => [group.categoryId, group]))
    const after = new Map(current.map(group => [group.categoryId, group]))
    const groups = new Map([...before, ...after])
    const categories = [...groups.values()]
        .sort((a, b) => (a.categoryId ?? Infinity) - (b.categoryId ?? Infinity))
        .map(({ categoryId, parentId, title }) => ({
            categoryId, parentId, title,
            ...change(new Decimal(before.get(categoryId)?.amount ?? 0), new Decimal(after.get(categoryId)?.amount ?? 0))
        }))
    return { expense: change(total(previous), total(current)), categories }
}

type MetricInput = {
    income: string
    expense: string
    purchaseAmount: string
    purchaseCount: number
    days: number
}

export function calculateMetrics(input: MetricInput) {
    const income = new Decimal(input.income)
    const expense = new Decimal(input.expense)
    return {
        averageCheck: input.purchaseCount ? rounded(new Decimal(input.purchaseAmount).div(input.purchaseCount)) : null,
        dailyExpense: rounded(expense.div(input.days)),
        savingsRatePercent: income.gt(0) ? rounded(income.minus(expense).times(100).div(income)) : null
    }
}
