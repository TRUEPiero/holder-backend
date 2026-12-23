import { test, expect } from 'bun:test'
import { Amount, type Facts } from '../modules/assistant/facts'
import { categoryChanges, compareCategory, stability, habits, observations } from '../modules/assistant/observations'
import { compile } from '../modules/assistant/rules'
import { assistantCalendar } from '../modules/assistant/periods'

const period = assistantCalendar(new Date('2025-03-01'), 'UTC').week()
function fact(gross: number, count = 10, refunds = 0, largest = 0, income = 1000): Facts {
    return {
        period, complete: true, income: new Amount(income), expense: new Amount(gross).minus(refunds),
        groups: new Map([[1, { gross: new Amount(gross), count, refunds: new Amount(refunds), largest: new Amount(largest) }]])
    }
}

test('A01–A03 and A08 explain the same net movement', () => {
    const compare = (n: number) => compareCategory(1, fact(n), [fact(4000)]).codes
    expect(compare(5200)).toContain('A01')
    expect(compare(5199)).not.toContain('A01')
    expect(compareCategory(1, fact(1999), [fact(1000)]).codes).not.toContain('A01')
    expect(compareCategory(1, fact(2000), [fact(1000)]).codes).toContain('A01')
    expect(compareCategory(1, fact(6000, 15, 400), [fact(3000)])).toMatchObject({
        codes: ['A01', 'A02', 'A03'], countEffect: '1500', priceEffect: '1500', refundEffect: '-400',
        delta: '2600', frequencyPercent: '50', checkPercent: '33.33', averageCheck: '400'
    })
    expect(compareCategory(1, fact(9000, 10, 0, 3500), [fact(5000)]).withoutLargest).toBe('5500')
    expect(compareCategory(1, fact(9000), [fact(0, 0)]).growthPercent).toBeNull()
    expect(compareCategory(1, fact(9000), [{ ...fact(100), complete: false }]).codes).toEqual([])
})

test('A01 applies the project threshold to growth without changing the reported amount', () => {
    const rules = compile({ overrides: { A01: { growthPercent: 33 } }, customRules: [] })
    const history = [fact(10000), fact(10000), fact(10000)]
    const [below] = categoryChanges(fact(13200), history, rules.comparison)
    expect(below.delta).toBe('3200')
    expect(below.codes).not.toContain('A01')
    expect(categoryChanges(fact(13300), history, rules.comparison)[0].codes).toContain('A01')
})

test('A07 counts all calendar days including zeros', () => {
    const rows = Array.from({ length: 4 }, (_, week) => ({
        week, weekday: 5, categoryId: 1, amount: new Amount(400), purchase: true
    }))
    expect(habits(rows)?.differencePercent).toBeNull()
    expect(habits([...rows, { ...rows[0], weekday: 1, amount: new Amount(2000) }])).toMatchObject({
        special: '100', regular: '50', differencePercent: '100'
    })
})

test('A09–A10 compare two quarters deterministically without mutating facts', () => {
    const months = [800, 800, 800, 900, 900, 900].map(n => fact(n))
    expect(stability(months)).toEqual({
        medianIncome: '1000', relativeMad: '0', deficits: 0,
        current: { saved: '600', rate: '20' }, previous: { saved: '300', rate: '10' }
    })
    const zeros = Array.from({ length: 6 }, (_, i) => fact(i ? 0 : 1, 0, 0, 0, 0))
    expect(stability(zeros)).toMatchObject({ deficits: 1, relativeMad: null, current: { rate: null } })
    const input = { months, weeks: months, days: [] }
    const before = JSON.stringify(months)
    expect(observations.analyze(input)).toEqual(observations.analyze(input))
    expect(JSON.stringify(months)).toBe(before)
})
