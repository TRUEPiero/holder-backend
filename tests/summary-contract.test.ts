import { test, expect } from 'bun:test'
import { parseSummary } from '../modules/project/src/modules/project/summary/contract'

test('S05/S07/S08 inclusive instant, offsets and malformed filters', () => {
    const start = '2024-02-29T05:00:00+05:00'
    const end = '2024-02-29T00:00:00Z'
    const filter = parseSummary('1', { start, end, cashboxIds: '1,2147483647' })
    expect(filter.start).toEqual(filter.end)
    expect(filter.cashboxIds).toEqual([1, 2147483647])
    for (const cashboxIds of ['', '1,1', '1,', '0', '-1', '2147483648', '1, 2']) {
        expect(() => parseSummary('1', { start, end, cashboxIds })).toThrow()
    }
    for (const date of ['2025-02-29T00:00:00Z', '2024-02-28T00:00:00', '2024-02-28T00:00:00.1234Z', '2024-03-01T00:00:00Z']) {
        expect(() => parseSummary('1', { start: date, end })).toThrow()
    }
    expect(() => parseSummary('1', { start, end: '2999-01-01T00:00:00Z' })).toThrow()
})
