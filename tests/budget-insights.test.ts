import { expect, test } from 'bun:test'
import { Prisma } from '@prisma/client'
import { budgetInsights } from '../modules/project/src/modules/budget/insights'

const period = {
    startDate: new Date('2024-11-10T00:00:00Z'),
    endDate: new Date('2024-11-12T00:00:00Z'),
    isActive: true
}
const totals = { amount: '1200', spent: '300', remaining: '900' }
const now = new Date('2024-11-10T23:59:59.999Z')

test('B01–B05 percentages retain sign, round ties away from zero and reject invalid limits', () => {
    expect(budgetInsights(period, totals, now)).toEqual({
        usedPercent: '25', remainingDays: 3, dailyRecommendation: '300'
    })
    for (const [spent, remaining, percent, daily] of [
        ['1200', '-200', '120', '0'], ['1000', '0', '100', '0'], ['-100', '1100', '-10', '550']
    ]) {
        const input = Object.freeze({ amount: '1000', spent, remaining })
        const result = budgetInsights(period, input, new Date('2024-11-11T00:00:00Z'))
        expect(result).toEqual({ usedPercent: percent, remainingDays: 2, dailyRecommendation: daily })
    }
    for (const [spent, expected] of [['1', '3.13'], ['-1', '-3.13'], ['0', '0']]) {
        const input = { amount: '32', spent, remaining: new Prisma.Decimal(32).minus(spent).toFixed() }
        expect(budgetInsights(period, input, now).usedPercent).toBe(expected)
    }
    const smallest = '0.' + '0'.repeat(29) + '1'
    const tiny = { amount: smallest, spent: '1', remaining: '-0.' + '9'.repeat(30) }
    expect(budgetInsights(period, tiny, now).usedPercent).toBe('1' + '0'.repeat(32))
    for (const amount of ['0', '-1']) {
        expect(() => budgetInsights(period, { ...totals, amount }, now)).toThrow('INTERNAL_ERROR')
    }
})

test('B06–B09 UTC boundaries, disabled and future budgets', () => {
    const midnight = new Date('2024-11-11T05:00:00+05:00')
    expect(budgetInsights(period, totals, midnight).dailyRecommendation).toBe('450')
    const last = budgetInsights(period, { ...totals, remaining: '12.349' }, period.endDate)
    expect(last).toMatchObject({ remainingDays: 1, dailyRecommendation: '12.34' })
    const inactive = { usedPercent: '25', remainingDays: 0, dailyRecommendation: null }
    for (const instant of [period.startDate.getTime() - 1, period.endDate.getTime() + 1]) {
        expect(budgetInsights(period, totals, new Date(instant))).toEqual(inactive)
    }
    expect(budgetInsights({ ...period, isActive: false }, totals, now)).toEqual(inactive)
    for (const [start, end] of [['2024-02-28','2024-03-01'], ['2024-12-31','2025-01-02']]) {
        const dates = { isActive: true, startDate: new Date(start), endDate: new Date(end) }
        expect(budgetInsights(dates, totals, dates.startDate).remainingDays).toBe(3)
    }
})

test('B08 daily recommendation never exceeds the remaining amount across all days', () => {
    for (const [remaining, expected] of [['100', '33.33'], ['0.001', '0'], ['2.999999999999999999999999999999', '0.99']]) {
        const result = budgetInsights(period, { amount: remaining, spent: '0', remaining }, now)
        expect(result.dailyRecommendation).toBe(expected)
        expect(new Prisma.Decimal(expected).times(result.remainingDays).lte(remaining)).toBe(true)
    }
})
