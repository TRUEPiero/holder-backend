import { expect, test } from 'bun:test'
import { Amount } from '../modules/assistant/facts'
import { day } from '../modules/assistant/periods'
import { anomaly, budgetWindow, exhaustion, paymentSignals, type Payment } from '../modules/assistant/signals'

const now = new Date('2026-01-05T12:00Z')
const end = new Date(+now + 3 * day)
test('UTC budget pace ignores incomplete dates, zeros remain in the divisor', () => {
    const { days } = budgetWindow(new Date('2026-01-01T10:00Z'), now)
    expect(days).toBe(3)
    const risk = (remaining: number, spent = 300, count = days) =>
        exhaustion(now, end, new Amount(remaining), new Amount(spent), count)
    expect(risk(200)).toMatchObject({ urgent: true, pace: '100', estimatedAt: '2026-01-07T12:00:00.000Z' })
    for (const result of [risk(300), risk(-1), risk(0), risk(200, 0), risk(200, 300, 2)])
        expect(result.urgent).toBe(false)
})

test('MAD uses up to 100 earlier purchases, including an even sample and flat history', () => {
    const check = (values: number[]) => anomaly(new Amount(12400), values.map(n => new Amount(n)))
    expect(check([850, 920, 1100, 780, 950, 1020, 890])).toEqual({ median: '920', mad: '70', sampleSize: 7 })
    expect(check([1, 2, 3, 4, 5, 6, 7, 8])?.median).toBe('4.5')
    expect(check(Array(6).fill(100))).toBeNull()
    expect(check(Array(7).fill(100))?.mad).toBe('0')
    expect(check(Array(101).fill(100))?.sampleSize).toBe(100)
})

test('one private signal per duplicate group, never expose descriptions', () => {
    function payment(id: number, seconds: number, description = 'Secret  Test'): Payment {
        return { id, cashboxId: 1, categoryId: 1, type: 'expense', amount: new Amount(3000),
            createdAt: new Date(+now + seconds * 1000), description }
    }
    const first = payment(1, 0)
    const history = Array.from({ length: 7 }, (_, i) => ({ ...payment(i + 10, (i - 7) * 500), amount: new Amount(10) }))
    const results = paymentSignals([...history, first, payment(2, 200), payment(3, 300, ' secret test ')], now)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ urgent: true, code: 'D01', relatedIds: [1, 2, 3], anomaly: { median: '10' } })
    expect(JSON.stringify(results).toLowerCase()).not.toContain('secret')
    expect(paymentSignals([first, payment(2, 301)], now)).toEqual([])
    expect(paymentSignals([first, payment(2, 300, '')], now)[0].urgent).toBe(false)
    expect(paymentSignals([first], now)).toEqual([])
})
