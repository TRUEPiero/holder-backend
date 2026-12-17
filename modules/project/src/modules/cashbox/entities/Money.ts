import { AppError } from '@common/errors'
import { DecimalClass as Decimal, type DecimalType } from '@shared-types/index'

export class Money {
    private readonly amount: DecimalType

    constructor(input: string | number) {
        const raw = String(input)
        const invalid = () => new AppError('INVALID_AMOUNT', 422, 'Expected positive decimal(65,30)')
        if (raw.length > 100 || !/^\d+(?:\.\d+)?(?:e[+-]?\d{1,3})?$/i.test(raw)) throw invalid()
        const amount = new Decimal(raw)
        if (!amount.isPositive() || amount.isZero() || amount.decimalPlaces() > 30 || amount.gte('1e35'))
            throw invalid()
        this.amount = amount
    }

    get() { return this.amount }
}

// Bun exposes the original token to the JSON reviver, before IEEE-754 rounding.
export async function parseMoney({ request }: { request: Request }, contentType: string) {
    if (contentType !== 'application/json') return
    const raw = await request.text()
    if (!raw) return
    try {
        return JSON.parse(raw, (key: string, value: unknown, context?: { source?: string }) => {
            if (key !== 'amount' || typeof value !== 'number') return value
            if (!context?.source) throw new Error('Missing number literal')
            return context.source
        })
    } catch {
        throw new AppError('INVALID_JSON', 400, 'Invalid JSON body')
    }
}
