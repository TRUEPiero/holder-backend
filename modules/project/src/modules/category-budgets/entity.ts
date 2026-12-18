import { Prisma } from '@prisma/client'
import { AppError } from '@common/errors'
import { Money } from '../cashbox/entities/Money'
import { timestamp } from '../project/summary/contract'

export type Period = { startDate: Date, endDate: Date, finishedAt: Date | null }
export type Status = 'planned' | 'active' | 'finished'

const Decimal = Prisma.Decimal.clone({ precision: 160 })

export function categorySpent(groups: { type: string, _sum: { amount: Prisma.Decimal | null } }[]) {
    let spent = new Decimal(0)
    for (const group of groups) {
        const amount = new Decimal(group._sum.amount ?? 0)
        spent = group.type === 'expense' ? spent.plus(amount) : spent.minus(amount)
    }
    return spent
}
export type Revision = { version: number, amount?: string, finish?: true }

export function invalid() {
    return new AppError('VALIDATION_ERROR', 422, 'Invalid category budget')
}

export function conflict() {
    return new AppError('CATEGORY_BUDGET_CONFLICT', 409, 'Check period, category and version')
}

export function period(start: string, end: string) {
    const startDate = timestamp(start, 'startDate')
    const endDate = timestamp(end, 'endDate')
    if (startDate > endDate) throw invalid()
    return { startDate, endDate }
}

export function statusAt(row: Period, now: Date): Status {
    if (row.finishedAt || now > row.endDate) return 'finished'
    return now < row.startDate ? 'planned' : 'active'
}

export function revision(row: Period, archived: boolean, patch: Revision, now: Date) {
    if ((patch.amount !== undefined) === (patch.finish !== undefined)) throw invalid()
    const status = statusAt(row, now)
    if (status === 'finished') throw conflict()
    if (patch.amount !== undefined) {
        if (archived) throw conflict()
        return { amount: new Money(patch.amount).get() }
    }
    if (status !== 'active' || patch.finish !== true) throw conflict()
    return { finishedAt: now }
}
