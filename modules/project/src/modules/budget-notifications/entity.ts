import { Prisma } from '@prisma/client'
import { AppError } from '@common/errors'

export type Kind = 'cashbox' | 'category'
export type Target = { projectId: number, kind: Kind, budgetId: number }
export const defaults = [50, 80, 100]
export const Decimal = Prisma.Decimal.clone({ precision: 160 })

export function conflict() {
    return new AppError('BUDGET_NOTIFICATION_CONFLICT', 409, 'Check budget, Telegram account and version')
}

export function validate(levels: number[]) {
    if (!levels.length || levels.length > 10 || levels.some((level, index) =>
        !Number.isInteger(level) || level < 1 || level > 100 || (index > 0 && level <= levels[index - 1])))
        throw new AppError('INVALID_THRESHOLDS', 422, 'Expected 1–10 increasing percentages from 1 to 100')
}

export function crossed(amount: string, spent: string, levels: number[], reached: number[]) {
    const scaled = new Decimal(spent).times(100)
    const limit = new Decimal(amount)
    return levels.filter(level => !reached.includes(level) && scaled.gte(limit.times(level)))
}
