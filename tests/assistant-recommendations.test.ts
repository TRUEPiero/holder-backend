import { expect, test } from 'bun:test'
import { Amount } from '../modules/assistant/facts'
import { day, assistantCalendar } from '../modules/assistant/periods'
import { alternatives, simulate, savingsGoal, rank, excludedTree } from '../modules/assistant/recommendations'

test('savings alternatives do not promise an unknown net amount or stack', () => {
    const gross = new Amount(6000)
    expect(simulate(10, gross, 5, new Amount(1000))).toMatchObject({
        upper: '3000.00', net: '2000.00', annual: '24000.00'
    })
    expect(simulate(10, gross, 5).net).toBeNull()
    expect(simulate(10, gross, 5, new Amount(3200)).net).toBe('-200.00')
    expect(() => simulate(10, gross, 11)).toThrow('INVALID_SIMULATION')
    expect(alternatives(10, gross, new Amount(5)).map(s => s.target)).toEqual([9, 8, 5])
    const period = assistantCalendar(new Date(), 'UTC').months(1)
    const month = { income: new Amount(8000), expense: new Amount(0), period, complete: true, groups: new Map() }
    const choices = ['500', '1200', null].map(net => ({ categoryId: 1, net }))
    expect(savingsGoal([month, month, month], new Amount(10000), choices)).toMatchObject({
        gap: '2000.00', remaining: '800.00'
    })
    expect(savingsGoal([month], new Amount(10000), choices)).toBeNull()
})

test('priorities are stable, personal, category-aware and time limited', () => {
    const now = new Date()
    const item = { id: 'a', topic: 'A05', categoryId: 2, reason: 'meal', asOf: now,
        effect: new Amount(400), urgent: false, sufficient: true }
    const policy = { userId: 1, projectId: 1, strategy: 'save', allowedTopics: ['A05'], excludedCategoryIds: [] }
    const hidden = ['x', 'y'].map(card => ({ ...policy, ...item, card, action: 'hidden' as const, at: now }))
    const expenses = new Amount(1000)
    const rows = rank([{ ...item, id: 'b' }, item], policy, [], expenses, now)
    expect(rows.map(r => [r.id, r.score.toFixed()])).toEqual([['a', '0.625']])
    expect(rank([item], policy, hidden, expenses, now)).toHaveLength(0)
    expect(rank([item], policy, hidden, expenses, new Date(+now + 30 * day))).toHaveLength(1)
    expect(rank([item], { ...policy, userId: 2 }, hidden, expenses, now)).toHaveLength(1)
    expect(rank([item], { ...policy, projectId: 2 }, hidden, expenses, now)).toHaveLength(1)
    expect(rank([item], { ...policy, strategy: 'observe' }, [], expenses, now)).toHaveLength(0)
    const excludedCategoryIds = excludedTree([1], [{ id: 2, parentId: 1 }])
    expect(rank([item], { ...policy, excludedCategoryIds }, [], expenses, now)).toHaveLength(0)
})
