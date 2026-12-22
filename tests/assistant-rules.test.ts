import { test, expect } from 'bun:test'
import { compile, evaluate, matches } from '../modules/assistant/rules'
import { Amount } from '../modules/assistant/facts'

const conditions = [
    { metric: 'growthPercent', op: 'gte', value: '20' },
    { metric: 'delta', op: 'gte', value: '1000' },
    { metric: 'purchaseCount', op: 'gte', value: 5 }
]
const custom = {
    key: 'delivery-growth', enabled: true, scope: 'category', categoryIds: [15], period: 'month',
    condition: { all: conditions }, template: 'category_growth', priority: 50, cooldownDays: 14
}

test('custom conditions respect unknown values, category scope and switches', () => {
    const rules = compile({ overrides: {}, customRules: [custom] })
    const values = { growthPercent: new Amount(20), delta: new Amount(1000), purchaseCount: new Amount(5) }
    expect(matches(rules, 'category', 'month', 'group', 15, values)).toHaveLength(1)
    expect(matches(rules, 'category', 'month', 'group', 16, values)).toHaveLength(0)
    expect(evaluate(rules.custom[0].condition, { ...values, growthPercent: null })).toBeNull()
    const any = compile({ overrides: {}, customRules: [{ ...custom, condition: { any: conditions } }] })
    expect(evaluate(any.custom[0].condition, { ...values, growthPercent: null })).toBe(true)
    rules.enabled.delete('A01')
    expect(matches(rules, 'category', 'month', 'group', 15, values)).toHaveLength(0)
})

test('reject unsupported input, incompatible scopes and unbounded conditions', () => {
    for (const overrides of [{ A06: { minSamples: 2 } }, { retention: 1 }, { A01: { formula: 'unknown' } }])
        expect(() => compile({ overrides, customRules: [] })).toThrow()
    for (const change of [{ scope: 'budget' }, { period: 'currentBudget' }, { condition: { all: [] } },
        { condition: { any: Array(11).fill(conditions[0]) } }, { condition: { all: [{ all: [custom.condition] }] } },
        { condition: { metric: 'expense', op: 'gt', value: 'not-a-number' } }])
        expect(() => compile({ overrides: {}, customRules: [{ ...custom, ...change }] })).toThrow()
})
