import { expect, test } from 'bun:test'
import { nextBoundary, preview, calculate, type Schedule } from '../modules/project/src/modules/recurring-budgets/entity'

const anchor = new Date('2026-01-15T10:00:00Z')
const end = new Date('2026-12-31T23:59:59.999Z')

test('I11 calendar and anchor boundaries are strictly later in UTC', () => {
    for (const [frequency, day, relative] of [
        ['week', 4, '2026-01-22'], ['month', 1, '2026-02-15'],
        ['quarter', 1, '2026-04-15'], ['year', 1, '2027-01-15']
    ] as const) {
        expect(nextBoundary({ anchor, frequency, mode: 'calendar' }, end)).toEqual(new Date(Date.UTC(2027,0,day)))
        expect(nextBoundary({ anchor, frequency, mode: 'anchor' }, anchor)).toEqual(new Date(relative + 'T10:00:00Z'))
    }
})

test('I11 clamping a short month never changes the anchor', () => {
    for (const [year, last] of [[2027,28],[2028,29]]) {
        const date = (month: number, day: number) => new Date(Date.UTC(year,month,day,9,0,0,123))
        const s = { frequency: 'month', mode: 'anchor', anchor: date(0,31) } as const
        const feb = nextBoundary(s, s.anchor)
        expect(feb).toEqual(date(1,last))
        expect(nextBoundary(s, feb)).toEqual(date(2,31))
    }
})

const plan: Schedule = { anchor, frequency: 'month', mode: 'calendar', baseAmount: '10000', carryEnabled: true, carryCap: null }

test('I12 exact carry, cap, refunds and overflow', () => {
    expect(calculate({ ...plan, carryEnabled: false }, '10000','7000').amount).toBe('10000')
    expect(calculate(plan, '10000','12000').carry).toBe('0')
    expect(calculate(plan, '10000','-200').amount).toBe('20200')
    expect(calculate({ ...plan, carryCap: '2000' }, '10000','7000').amount).toBe('12000')
    expect(calculate({ ...plan, baseAmount: '0.1' }, '0.2','0').amount).toBe('0.3')
    let amount = '10000'
    for (let i = 0; i < 3; i++) amount = calculate(plan, amount,'0').amount
    expect(amount).toBe('40000')
    expect(() => calculate(plan, '9'.repeat(35),'0')).toThrow()
    for (const value of ['0','-1','1e2','1.' + '1'.repeat(31)])
        expect(() => calculate({ ...plan, baseAmount: value }, '1','0')).toThrow()
})

test('I11 preview is pure and early completion does not reschedule or change the base', () => {
    const source = Object.freeze({ amount: '8000', endDate: end, finishedAt: new Date('2026-12-20') })
    const result = preview(Object.freeze(plan), source, '7000')
    expect(result).toMatchObject({ nextStart: new Date('2027-01-01'), amount: '11000', baseAmount: '10000' })
    expect(result.endDate).toEqual(new Date('2027-01-31T23:59:59.999Z'))
})
