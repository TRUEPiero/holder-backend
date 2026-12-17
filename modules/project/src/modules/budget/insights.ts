import { Prisma } from '@prisma/client'
import { AppError } from '@common/errors'

// Keep full precision when dividing an aggregate by a very small decimal(65,30) limit.
const Decimal = Prisma.Decimal.clone({ precision: 160 })
const millisecondsPerDay = 86_400_000

type BudgetPeriod = {
    startDate: Date
    endDate: Date
    isActive: boolean
}

type BudgetTotals = {
    amount: string
    spent: string
    remaining: string
}

function daysLeft(period: BudgetPeriod, now: Date) {
    if (!period.isActive || now < period.startDate || now > period.endDate) return 0

    // Count calendar dates, including both today and the last day, even at midnight.
    const today = Math.floor(now.getTime() / millisecondsPerDay)
    const lastDay = Math.floor(period.endDate.getTime() / millisecondsPerDay)
    return lastDay - today + 1
}

export function budgetInsights(period: BudgetPeriod, totals: BudgetTotals, now: Date) {
    const limit = new Decimal(totals.amount)
    if (!limit.gt(0)) throw new AppError('INTERNAL_ERROR', 500, 'Unexpected error')

    const percent = new Decimal(totals.spent).times(100).div(limit)
    const usedPercent = percent.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed()
    const remainingDays = daysLeft(period, now)
    if (!remainingDays) return { usedPercent, remainingDays, dailyRecommendation: null }

    const available = Decimal.max(0, totals.remaining)
    const dailyRecommendation = available.div(remainingDays).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed()
    return { usedPercent, remainingDays, dailyRecommendation }
}
