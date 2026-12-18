import { Prisma } from '@prisma/client'
import { AppError } from '@common/errors'

const Decimal = Prisma.Decimal.clone({ precision: 160 })
const week = 7 * 86400000
type Calendar = {
    frequency: 'week' | 'month' | 'quarter' | 'year'
    mode: 'calendar' | 'anchor'
    anchor: Date
}
type Limits = { baseAmount: string, carryEnabled: boolean, carryCap: string | null }
export type Schedule = Calendar & Limits

export function nextBoundary({ frequency, mode, anchor }: Calendar, after: Date) {
    const calendar = mode === 'calendar'
    if (frequency === 'week') {
        const origin = calendar ? Date.UTC(1970, 0, 5) : +anchor
        return new Date(origin + (Math.floor((+after - origin) / week) + 1) * week)
    }
    const step = { month: 1, quarter: 3, year: 12 }[frequency]
    const origin = calendar ? new Date(Date.UTC(1970, 0, 1)) : anchor
    const year = origin.getUTCFullYear()
    const months = (after.getUTCFullYear() - year) * 12 + after.getUTCMonth() - origin.getUTCMonth()
    function boundary(index: number) {
        const month = origin.getUTCMonth() + index * step
        const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
        const result = new Date(origin)
        result.setUTCFullYear(year, month, Math.min(last, origin.getUTCDate()))
        return result
    }
    const index = Math.floor(months / step)
    const candidate = boundary(index)
    return candidate > after ? candidate : boundary(index + 1)
}

export function positive(value: string) {
    if (!/^\d{1,35}(\.\d{1,30})?$/.test(value) || !new Decimal(value).gt(0))
        throw new AppError('INVALID_BUDGET_AMOUNT', 422)
    return new Decimal(value)
}

export function calculate(plan: Limits, previous: string, spent: string) {
    const base = positive(plan.baseAmount)
    const remaining = new Decimal(previous).minus(spent)
    let carry = plan.carryEnabled ? Decimal.max(0, remaining) : new Decimal(0)
    if (plan.carryCap !== null) carry = Decimal.min(carry, positive(plan.carryCap))
    const amount = base.plus(carry)
    if (amount.gte('1e35')) throw new AppError('AMOUNT_OVERFLOW', 409)
    return {
        baseAmount: base.toFixed(), previous, spent, remaining: remaining.toFixed(),
        carry: carry.toFixed(), amount: amount.toFixed(), carryCap: plan.carryCap, carryEnabled: plan.carryEnabled
    }
}

export function preview(plan: Schedule, source: { amount: string, endDate: Date }, spent: string) {
    const nextStart = nextBoundary(plan, source.endDate)
    const endDate = new Date(+nextBoundary(plan, nextStart) - 1)
    return { nextStart, endDate, ...calculate(plan, source.amount, spent) }
}
