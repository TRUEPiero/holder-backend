type Fields = Record<string, unknown>
export type Choices = Record<string, 'mine' | 'current'>

function record(value: unknown): Fields {
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {}
}

function stable(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stable)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => [k, stable(v)]))
}

const equal = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b))

function index(value: unknown) {
    const rows: unknown[] = Array.isArray(value) ? value : []
    return Object.fromEntries(rows.map(row => [String(record(row).key), row]))
}

export function mergeRules(base: unknown, mine: unknown, current: unknown, choices: Choices = {}) {
    const conflicts: string[] = []
    function pick(path: string, a: unknown, b: unknown, c: unknown, depth: number): unknown {
        if (equal(a,b)) return c
        if (equal(a,c) || equal(b,c)) return b
        if (depth && (depth === 2 || path.startsWith('overrides.') || (b && c))) {
            const [before, left, right] = [record(a), record(b), record(c)]
            const keys = new Set([...Object.keys(before), ...Object.keys(left), ...Object.keys(right)])
            const entries: [string, unknown][] = []
            for (const key of keys) {
                const child = pick(path + '.' + key, before[key], left[key], right[key], depth - 1)
                if (child !== undefined) entries.push([key, child])
            }
            return Object.fromEntries(entries)
        }
        conflicts.push(path)
        return choices[path] === 'current' ? c : b
    }
    const [a,b,c] = [record(base),record(mine),record(current)]
    const overrides = pick('overrides', a.overrides, b.overrides, c.overrides, 2)
    const custom = pick('customRules', index(a.customRules), index(b.customRules), index(c.customRules), 2)
    return { conflicts, merged: { overrides, customRules: Object.values(record(custom)) } }
}
