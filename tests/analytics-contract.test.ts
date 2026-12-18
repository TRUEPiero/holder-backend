import { expect, test } from 'bun:test'
import { calculateMetrics, compareExpenses } from '../modules/project/src/modules/project/analytics/calculations'
import { parseAnalytics } from '../modules/project/src/modules/project/analytics/contract'

const start = '2024-03-01T05:00:00+05:00'
const end = '2024-03-02T23:59:59.999Z'

test('F01 F02 F07 F10 inclusive periods and UTC points', () => {
    const range = parseAnalytics('1', { start, end })
    expect(range.previous).toEqual({
        start: new Date('2024-02-28T00:00:00Z'), end: new Date('2024-02-29T23:59:59.999Z')
    })
    expect(range.points).toEqual([new Date('2024-03-01T23:59:59.999Z'), new Date(end)])
    const instant = parseAnalytics('1', { start, end: start, compareStart: '2024-02-24T00:00:00Z', compareEnd: start })
    expect(instant.points).toEqual([new Date(start)])
    expect(instant.previous.end).toEqual(new Date(start))
    expect(parseAnalytics('1', { start, end: '2024-03-02T00:00:00Z' }).points).toHaveLength(2)
})

test('F03 date count, malformed pairs and filters', () => {
    const year = { start: '2024-01-01T00:00:00Z', end: '2024-12-31T23:59:59.999Z' }
    expect(parseAnalytics('1', year).points).toHaveLength(366)
    for (const fields of [
        { end: '2025-01-01T00:00:00Z' }, { compareStart: start }, { compareEnd: end },
        { compareStart: end, compareEnd: start }, { start: '2024-03-01T00:00:00' },
        { cashboxIds: '1,1' }, { end: '2999-01-01T00:00:00Z' }
    ]) expect(() => parseAnalytics('1', { ...year, ...fields })).toThrow()
})

test('F04–F06 category union, missing and negative bases', () => {
    const group = (categoryId: number | null, amount: string) => ({ categoryId, amount, title: null, parentId: null })
    const result = compareExpenses([group(1, '80'), group(null, '20')], [group(1, '100'), group(2, '30')])
    expect(result.expense).toEqual({ previous: '100', current: '130', delta: '30', changePercent: '30' })
    expect(result.categories.map(row => [row.categoryId, row.delta, row.changePercent])).toEqual([
        [1, '20', '25'], [2, '30', null], [null, '-20', '-100']
    ])
    expect(compareExpenses([group(1, '-5')], [group(1, '10')]).expense).toMatchObject({ delta: '15', changePercent: null })
    expect(compareExpenses([group(1, '10')], [group(1, '-10')]).expense.changePercent).toBe('-200')
    expect(compareExpenses([], [group(1, '0.000000000000000000000000000001')]).expense.delta)
        .toBe('0.000000000000000000000000000001')
})

test('F10–F13 net rates and gross purchases round only at output', () => {
    const empty = { days: 1, purchaseAmount: '0', purchaseCount: 0, income: '0', expense: '0' }
    expect(calculateMetrics(empty)).toEqual({ averageCheck: null, dailyExpense: '0', savingsRatePercent: null })
    expect(calculateMetrics({ ...empty, income: '-1', expense: '-10' })).toEqual({
        averageCheck: null, dailyExpense: '-10', savingsRatePercent: null
    })
    expect(calculateMetrics({ ...empty, income: '10', expense: '-3.125' })).toEqual({
        averageCheck: null, dailyExpense: '-3.13', savingsRatePercent: '131.25'
    })
    expect(calculateMetrics({ ...empty, income: '2', expense: '3.125', purchaseAmount: '3.125', purchaseCount: 1 }))
        .toEqual({ averageCheck: '3.13', dailyExpense: '3.13', savingsRatePercent: '-56.25' })
})
