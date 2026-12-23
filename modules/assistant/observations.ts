import { Amount, emptyGroup, net, type Facts, type Money } from './facts'

export const engineVersion = 1
export const sum = (values: Money[]) => values.reduce((total, x) => total.plus(x), new Amount(0))
export const display = (x: Money | null) => x?.toDecimalPlaces(2, Amount.ROUND_HALF_UP).toFixed() ?? null
const percent = (delta: Money, base: Money) => base.gt(0) ? delta.times(100).div(base) : null

export function median(values: Money[]) {
    if (!values.length) throw new RangeError('Empty sample')
    const sorted = [...values].sort((a, b) => a.cmp(b))
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle] : sorted[middle - 1].plus(sorted[middle]).div(2)
}

export const thresholds = {
    growthPercent: 30, minDelta: '1000', checkChange: 20, frequencyChange: 20,
    checkCount: 3, frequencyCount: 3, contribution: 50, specialDays: [5, 6]
}

export function compareCategory(id: number | null, current: Facts, history: Facts[], rules = thresholds) {
    const group = current.groups.get(id) ?? emptyGroup()
    const previous = history.map(f => f.groups.get(id) ?? emptyGroup())
    const complete = current.complete && history.length > 0 && history.every(f => f.complete)
    const expense = net(group)
    const fact = { categoryId: id, expense: expense.toFixed(), count: group.count }
    if (!complete) return { ...fact, baseline: null, delta: null, growthPercent: null, withoutLargest: null, limitations: ['insufficient_history'], codes: [] as string[] }

    const gross = sum(previous.map(p => p.gross))
    const refunds = sum(previous.map(p => p.refunds)).div(history.length)
    const base = gross.div(history.length).minus(refunds)
    const delta = expense.minus(base)
    const growth = percent(delta, base)
    const total = previous.reduce((n, p) => n + p.count, 0)
    const usual = new Amount(total).div(history.length)
    const days = history.reduce((n, f) => n + f.period.days, 0)
    const expected = new Amount(total).times(current.period.days).div(days)
    const frequency = percent(new Amount(group.count).minus(expected), expected)
    const check = group.count >= rules.checkCount && total >= rules.checkCount
        ? group.gross.div(group.count) : null
    const baseCheck = check ? gross.div(total) : null
    const price = check && baseCheck ? percent(check.minus(baseCheck), baseCheck) : null
    const codes: string[] = []
    if (growth?.gte(rules.growthPercent) && delta.gte(rules.minDelta)) codes.push('A01')
    if (price?.abs().gte(rules.checkChange)) codes.push('A02')
    if (usual.gte(rules.frequencyCount) && frequency?.abs().gte(rules.frequencyChange)) codes.push('A03')
    const oneOff = delta.gt(0) && group.largest.times(100).gte(delta.times(rules.contribution))
    if (oneOff) codes.push('A08')

    const countEffect = baseCheck?.times(new Amount(group.count).minus(usual)) ?? null
    const priceEffect = check && baseCheck ? check.minus(baseCheck).times(group.count) : null
    const refundEffect = refunds.minus(group.refunds)
    const rounding = countEffect && priceEffect
        ? delta.toDP(2).minus(countEffect.toDP(2)).minus(priceEffect.toDP(2)).minus(refundEffect.toDP(2)) : null
    return {
        ...fact, codes, limitations: base.gt(0) ? [] : ['non_positive_base'],
        newActivity: !total && group.count > 0, baseline: base.toFixed(), delta: delta.toFixed(),
        growthPercent: display(growth), frequencyPercent: display(frequency), checkPercent: display(price),
        averageCheck: display(check), previousCheck: display(baseCheck), usualCount: display(usual),
        countEffect: display(countEffect), priceEffect: display(priceEffect), refundEffect: display(refundEffect),
        rounding: display(rounding), withoutLargest: oneOff ? expense.minus(group.largest).toFixed() : null
    }
}

export function categoryChanges(current: Facts, history: Facts[], rules: typeof thresholds) {
    const ids = new Set([current, ...history].flatMap(f => [...f.groups.keys()]))
    return [...ids].map(id => compareCategory(id, current, history, rules)).sort((a, b) =>
        new Amount(b.delta ?? 0).cmp(a.delta ?? 0) || (a.categoryId ?? Infinity) - (b.categoryId ?? Infinity))
}

function savings(months: Facts[]) {
    const income = sum(months.map(m => m.income))
    const saved = income.minus(sum(months.map(m => m.expense)))
    return { saved: saved.toFixed(), rate: display(percent(saved, income)) }
}

// Windows are ordered from most recent to oldest.
export function stability(months: Facts[]) {
    if (months.length !== 6 || months.some(m => !m.complete)) return null
    const incomes = months.map(m => m.income)
    const typical = median(incomes)
    const mad = median(incomes.map(x => x.minus(typical).abs()))
    return {
        medianIncome: typical.toFixed(), relativeMad: typical.gt(0) ? display(mad.div(typical)) : null,
        deficits: months.filter(m => m.expense.gt(m.income)).length,
        current: savings(months.slice(0, 3)), previous: savings(months.slice(3))
    }
}

export type DayExpense = { week: number, weekday: number, categoryId: number | null, amount: Money, purchase: boolean }

export function habits(rows: DayExpense[], specialDays = thresholds.specialDays) {
    if (new Set(rows.filter(r => r.purchase).map(r => r.week)).size < 4) return null
    const totals = new Map<number | null, Money>()
    let special = new Amount(0)
    let regular = new Amount(0)
    for (const row of rows) {
        const selected = specialDays.includes(row.weekday)
        const daily = row.amount.div(8 * (selected ? specialDays.length : 7 - specialDays.length))
        if (selected) special = special.plus(daily)
        else regular = regular.plus(daily)
        const amount = totals.get(row.categoryId) ?? new Amount(0)
        totals.set(row.categoryId, selected ? amount.plus(daily) : amount.minus(daily))
    }
    return {
        specialDays, special: display(special), regular: display(regular),
        differencePercent: display(percent(special.minus(regular), regular)),
        contributions: [...totals].map(([categoryId, amount]) => ({ categoryId, amount: display(amount) }))
    }
}

export interface FinancialAnalyzer<Input, Output> {
    version: number
    analyze(input: Input): Output
}

type ObservationInput = { weeks: Facts[], months: Facts[], days: DayExpense[], comparison?: typeof thresholds }

export const observations = {
    version: engineVersion,
    analyze({ weeks, months, days, comparison = thresholds }: ObservationInput) {
        return {
            ruleVersion: engineVersion,
            quality: months.every(m => m.complete) && weeks.every(w => w.complete) ? 'sufficient' : 'partial',
            weekly: categoryChanges(weeks[0], weeks.slice(1, 5), comparison),
            monthly: categoryChanges(months[0], months.slice(1, 4), comparison),
            stability: stability(months),
            habits: weeks.length === 8 && weeks.every(w => w.complete) ? habits(days, comparison.specialDays) : null
        }
    }
} satisfies FinancialAnalyzer<ObservationInput, object>
