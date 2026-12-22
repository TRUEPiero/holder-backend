import { Amount, type Money } from './facts'
import { thresholds, categoryChanges, stability, habits, type DayExpense } from './observations'
import { alertRules } from './signals'
import { invalid } from './repositories/commands'
import type { Facts } from './facts'

const range = (min: number, max: number, initial: number, step = 1) => ({ min, max, initial, step })
const change = { changePercent: range(1, 1000, 20), minPurchases: range(3, 100, 3) }
const minDelta = range(0, 1e9, 1000, 0.01)
export const catalog: Record<string, Record<string, ReturnType<typeof range>>> = {
    A01: { growthPercent: range(1, 1000, 30), minDelta },
    A02: change, A03: change,
    A04: { horizonHours: range(1, 168, 72), lookbackDays: range(3, 31, 14) },
    A05: { minPurchases: range(5, 100, 5) },
    A06: { minSamples: range(7, 100, 7), madThreshold: range(2, 10, 3.5, 0.1), minDelta,
        zeroMadMultiplier: range(1.5, 10, 2, 0.1) },
    A07: {}, A08: { contributionPercent: range(1, 100, 50) },
    A09: { deficitMonths: range(1, 6, 1) }, A10: { differencePoints: range(0, 100, 0) },
    D01: { windowSeconds: range(30, 600, 300) }
}
export const metrics: Record<string, Record<string, string>> = {
    project: { net: 'money', savingsRatePercent: 'percent', deficitMonths: 'integer' },
    category: { expense: 'money', delta: 'money', growthPercent: 'percent', purchaseCount: 'integer', averageCheck: 'money' },
    budget: { usedPercent: 'percent', remaining: 'money', hoursToExhaustion: 'hours' }
}
export const templates: Record<string, string> = {
    category_growth: 'category', budget_watch: 'budget', habit_summary: 'category', savings_change: 'project'
}
export const operators = ['gt', 'gte', 'lt', 'lte', 'eq']
type Leaf = { metric: string, op: string, value: string | number }
type Tree = Leaf | { mode: 'all' | 'any', children: Tree[] }
export type CustomRule = {
    key: string, enabled: boolean, template: string, period: string, scope: string,
    categoryIds: number[], condition: Tree, priority: number, cooldownDays: number
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(value: unknown, allowed: string[]) {
    if (!record(value) || Object.keys(value).some(k => !allowed.includes(k))) throw invalid()
    return value
}

function integer(value: unknown, min: number, max: number) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw invalid()
    return value
}

function list(value: unknown, max: number, size: number) {
    if (!Array.isArray(value) || value.length > size || new Set(value).size !== value.length) throw invalid()
    return value.map(item => integer(item, 1, max))
}

function condition(raw: unknown, scope: string) {
    let count = 0
    function parse(node: unknown, depth: number): Tree {
        if (!record(node)) throw invalid()
        if ('any' in node || 'all' in node) {
            const mode = 'all' in node ? 'all' : 'any'
            const children = node[mode]
            if (depth >= 2 || Object.keys(node).length !== 1 || !Array.isArray(children) || !children.length || children.length > 10)
                throw invalid()
            return { mode, children: children.map(child => parse(child, depth + 1)) }
        }
        const { metric, op, value } = fields(node, ['metric', 'op', 'value'])
        if (++count > 10 || typeof metric !== 'string' || !Object.hasOwn(metrics[scope], metric) ||
            typeof op !== 'string' || !operators.includes(op)) throw invalid()
        if (metrics[scope][metric] === 'integer') return { metric, op, value: integer(value, 0, 2147483647) }
        if (typeof value !== 'string' || !/^-?\d{1,35}(\.\d{1,30})?$/.test(value)) throw invalid()
        return { metric, op, value }
    }
    return parse(raw, 0)
}

function customRule(value: unknown): CustomRule {
    const row = fields(value, ['key','enabled','template','period','scope','categoryIds','condition','priority','cooldownDays'])
    const { key, enabled, template, period, scope } = row
    if (typeof key !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(key) || typeof enabled !== 'boolean'
        || typeof template !== 'string' || typeof scope !== 'string' || !Object.hasOwn(templates, template)
        || templates[template] !== scope || typeof period !== 'string' ||
        !(scope === 'budget' ? ['currentBudget'] : ['week', 'month']).includes(period)) throw invalid()
    const categoryIds = list(row.categoryIds === undefined ? [] : row.categoryIds, 2147483647, 200)
    if (scope !== 'category' && categoryIds.length) throw invalid()
    return { key, enabled, template, period, scope, categoryIds, condition: condition(row.condition, scope),
        priority: integer(row.priority, 0, 100), cooldownDays: integer(row.cooldownDays, 1, 90) }
}

export function compile(payload: unknown) {
    const input = fields(payload, ['overrides', 'customRules'])
    const overrides = fields(input.overrides, Object.keys(catalog))
    if (!Array.isArray(input.customRules) || input.customRules.length > 20) throw invalid()
    const custom = input.customRules.map(customRule)
    if (new Set(custom.map(r => r.key)).size !== custom.length) throw invalid()
    const enabled = new Set<string>()
    const params: Record<string, Record<string, number>> = {}
    const priorities: Record<string, number> = {}
    let reductions = [15, 25, 50]
    let specialDays = thresholds.specialDays
    for (const [code, schema] of Object.entries(catalog)) {
        const extras = code === 'A05' ? ['reductions'] : code === 'A07' ? ['specialDays'] : []
        const row = fields(Object.hasOwn(overrides, code) ? overrides[code] : {}, ['enabled', 'priority', ...extras, ...Object.keys(schema)])
        if ('enabled' in row && typeof row.enabled !== 'boolean') throw invalid()
        if (row.enabled !== false) enabled.add(code)
        priorities[code] = 'priority' in row ? integer(row.priority, 0, 100) : 50
        if ('reductions' in row) reductions = list(row.reductions, 75, 3)
        if ('specialDays' in row) specialDays = list(row.specialDays, 7, 6)
        if (!reductions.length || !specialDays.length) throw invalid()
        params[code] = {}
        for (const [name, spec] of Object.entries(schema)) {
            const value = name in row ? row[name] : spec.initial
            if (typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max ||
                !new Amount(String(value)).mod(String(spec.step)).isZero()) throw invalid()
            params[code][name] = value
        }
    }
    const { A01, A02, A03, A04, A06, A08, D01 } = params
    return {
        enabled, priorities, params, custom, reductions,
        comparison: { ...thresholds, growthPercent: A01.growthPercent, minDelta: String(A01.minDelta),
            checkChange: A02.changePercent, checkCount: A02.minPurchases, frequencyChange: A03.changePercent,
            frequencyCount: A03.minPurchases, contribution: A08.contributionPercent, specialDays },
        alerts: { ...alertRules, ...A04, ...D01, minSamples: A06.minSamples, minDelta: String(A06.minDelta),
            madThreshold: String(A06.madThreshold), zeroMadMultiplier: String(A06.zeroMadMultiplier) }
    }
}

export const defaults = { overrides: {}, customRules: [] }
export type Rules = ReturnType<typeof compile>
type Values = Record<string, Money | null>
export function evaluate(tree: Tree, values: Values): boolean | null {
    if ('children' in tree) {
        const parts = tree.children.map(child => evaluate(child, values))
        const any = tree.mode === 'any'
        if (parts.includes(any)) return any
        return parts.includes(null) ? null : !any
    }
    const value = values[tree.metric]
    if (value == null) return null
    const cmp = value.cmp(tree.value)
    return { gt: cmp > 0, gte: cmp >= 0, lt: cmp < 0, lte: cmp <= 0, eq: cmp === 0 }[tree.op] ?? null
}

export type Match = { period: string, key: string, template: string, categoryId: number | null, subject: string, topic: string,
    priority: number, cooldownDays: number, condition: Tree, values: Record<string, string | null> }

export function matches(rules: Rules, scope: string, period: string, subject: string,
    categoryId: number | null, values: Values) {
    const results: Match[] = []
    for (const rule of rules.custom) {
        if (!rule.enabled || rule.scope !== scope || rule.period !== period) continue
        if (rule.categoryIds.length && (categoryId === null || !rule.categoryIds.includes(categoryId))) continue
        const topic = { category_growth: 'A01', budget_watch: 'A04', habit_summary: 'A07', savings_change: 'A10' }[rule.template]
        if (!topic || !rules.enabled.has(topic) || evaluate(rule.condition, values) !== true) continue
        results.push({ ...rule, topic, categoryId, subject, values: Object.fromEntries(
            Object.entries(values).map(([k, v]) => [k, v?.toFixed() ?? null])) })
    }
    return results
}

export function financialRules(rules: Rules, period: string, windows: Facts[], deficits: number | undefined) {
    const [current, ...history] = windows
    const subject = current.period.from.toISOString()
    const flow = current.income.minus(current.expense)
    const result = matches(rules, 'project', period, subject, null, {
        net: current.complete ? flow : null,
        savingsRatePercent: current.complete && current.income.gt(0) ? flow.times(100).div(current.income) : null,
        deficitMonths: deficits === undefined ? null : new Amount(deficits)
    })
    for (const item of categoryChanges(current, history, rules.comparison)) {
        const group = current.groups.get(item.categoryId)
        const base = item.baseline ? new Amount(item.baseline) : null
        const delta = item.delta ? new Amount(item.delta) : null
        result.push(...matches(rules, 'category', period, subject + '/' + item.categoryId, item.categoryId, {
            expense: current.complete ? new Amount(item.expense) : null,
            delta, growthPercent: base?.gt(0) && delta ? delta.times(100).div(base) : null,
            purchaseCount: current.complete ? new Amount(item.count) : null,
            averageCheck: current.complete && group && group.count >= 3 ? group.gross.div(group.count) : null
        }))
    }
    return result
}
