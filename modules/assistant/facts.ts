import { Prisma } from '@prisma/client'
import type { Interval } from './periods'

export const Amount = Prisma.Decimal.clone({ precision: 80 })
export type Money = Prisma.Decimal
export type Purchases = { count: number, gross: Money, refunds: Money, largest: Money }
export type Facts = {
    period: Interval
    complete: boolean
    income: Money
    expense: Money
    groups: Map<number | null, Purchases>
}

export function emptyGroup(): Purchases {
    return { count: 0, gross: new Amount(0), refunds: new Amount(0), largest: new Amount(0) }
}

export function net(group: Purchases) {
    return group.gross.minus(group.refunds)
}
