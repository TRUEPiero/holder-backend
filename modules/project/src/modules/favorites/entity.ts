import { AppError } from '@common/errors'
import { Money } from '../cashbox/entities/Money'
import { normalize } from '../transaction/classification/selection'

export type Scope = { projectId: number, userId: number }
export type Fields = {
    title: string
    amount: string
    type: 'income' | 'expense'
    cashboxId: number
    categoryId?: number | null
    description?: string | null
    tagIds?: number[]
}

export function conflict() {
    return new AppError('FAVORITE_CONFLICT', 409, 'Refresh favorites before continuing')
}

export function invalid() {
    return new AppError('INVALID_FAVORITE', 422, 'Invalid favorite fields')
}

export function validateKey(key: string) {
    if (!key || !/^[!-~]{1,128}$/.test(key)) throw new AppError('INVALID_KEY', 422, 'Invalid Idempotency-Key')
}

export function fields(input: Fields) {
    const { type, cashboxId, description = null, categoryId = null, tagIds = [] } = input
    const title = input.title.trim()
    if (!title || [...title].length > 80 || (description && [...description].length > 500) ||
        !['income','expense'].includes(type) || typeof input.amount !== 'string' ||
        !Number.isInteger(cashboxId) || cashboxId <= 0 || cashboxId > 2147483647) throw invalid()
    normalize({ categoryId, tagIds })
    return { title, type, cashboxId, amount: new Money(input.amount).get().toFixed(), description, categoryId, tagIds }
}
