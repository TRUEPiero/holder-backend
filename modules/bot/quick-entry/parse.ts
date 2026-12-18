import { AppError } from '@common/errors'
import { Money } from '../../project/src/modules/cashbox/entities/Money'

export type Entry = { type: 'income' | 'expense', amount: string, description: string }

// Ignore ordinary chat, but explain malformed attempts at a payment.
export function parseEntry(input: string): Entry | 'invalid' | undefined {
    const text = input.trim()
    if (!/^[+−-]*\d/.test(text)) return
    const match = /^([+−-]?)(\d+(?:[.,]\d+)?)\s+(.+)$/u.exec(text)
    if (!match || [...match[3]].length > 500) return 'invalid'
    try {
        return {
            type: match[1] === '+' ? 'income' : 'expense',
            amount: new Money(match[2].replace(',', '.')).get().toFixed(),
            description: match[3]
        }
    } catch (error) {
        if (error instanceof AppError && error.code === 'INVALID_AMOUNT') return 'invalid'
        throw error
    }
}
