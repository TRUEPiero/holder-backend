import { expect, test } from 'bun:test'
import db from '../src/common/prisma'
import { assistantCalendar, day, covered } from '../modules/assistant/periods'
import { SignalRepository } from '../modules/assistant/repositories/signals'
import { FactsRepository } from '../modules/assistant/repositories/facts'
import { turnover } from '../modules/project/src/modules/project/summary/repository'
import { spending } from '../modules/project/src/modules/project/analytics/repository'
import { parseAnalytics } from '../modules/project/src/modules/project/analytics/contract'

test('prefix clips February and coverage detects gaps between accounts', () => {
    const dates = assistantCalendar(new Date('2025-03-31'), 'UTC')
    const prefix = dates.prefix()
    expect(prefix.truncated).toBe(true)
    expect(prefix.windows.map(period => period.days)).toEqual([28, 28, 28, 28])
    const period = dates.months(1)
    expect(covered(period, period.from, [])).toBe(false)
    expect(covered(period, period.from, [
        { createdAt: period.from, archivedAt: new Date('2025-02-05') },
        { createdAt: new Date('2025-02-06'), archivedAt: null }
    ])).toBe(false)
})

test('DST preserves adjacent local days', () => {
    for (const [month, date, hours] of [[2, 9, 23], [10, 2, 25]]) {
        const label = Date.UTC(2025, month, date)
        const dates = assistantCalendar(new Date(label), 'America/New_York')
        const period = dates.interval(label, label + day)
        expect(period.to.getTime() - period.from.getTime()).toBe(hours * 3600000)
        expect(period.to).toEqual(dates.interval(label + day, label + 2 * day).from)
    }
})

test('external amounts agree with summary and analytics after closure and reclassification', async () => {
    const rollback = new Error('rollback fixture')
    await expect(db.$transaction(async tx => {
        const create = () => tx.user.create({ data: {
            name: 'Fixture', email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID()
        } })
        const owner = await create()
        const second = await create()
        const createdAt = new Date('2024-01-01')
        const project = await tx.project.create({ data: { title: 'Fixture', ownerId: owner.id, createdAt } })
        const projectId = project.id
        const account = (title: string) => tx.cashbox.create({ data: { projectId, title, createdAt } })
        const first = await account('closed')
        const other = await account('open')
        const tag = (title: string) => tx.transactionTag.create({ data: { projectId, title } })
        const main = await tag('main')
        const extra = await tag('extra')
        const set = await tx.tagSet.create({ data: { projectId, key: 'extra' } })
        await tx.tagSetMember.create({ data: { projectId, setId: set.id, tagId: extra.id } })
        const dates = assistantCalendar(new Date('2025-03-01'), 'UTC')
        const period = dates.months(1)
        const payment = (amount: string, type: 'income' | 'expense', cashboxId = first.id,
            authorId = owner.id, at = period.from) => tx.transaction.create({ data: {
                amount, type, authorId, cashboxId, createdAt: at, tagId: main.id, extraTagSetId: set.id
            } })
        const purchase = await payment('0.10', 'expense')
        await payment('0.20', 'expense', first.id, second.id)
        const outgoing = await payment('10', 'expense')
        const incoming = await payment('10', 'income', other.id)
        await tx.transfer.create({ data: { expenseId: outgoing.id, incomeId: incoming.id } })
        const original = await payment('3', 'expense')
        const refund = await payment('3', 'income')
        await tx.transfer.create({ data: { expenseId: original.id, cancelExpenseId: refund.id, cancelAt: period.from } })
        await payment('100', 'expense', other.id, owner.id, period.to)
        await tx.cashbox.update({ where: { id: first.id }, data: { archivedAt: period.to } })
        const active = await new SignalRepository().recent(tx, projectId, new Date(+period.to - 1), period.from, 300)
        expect(active.map(r => r.amount.toFixed())).toEqual(['0.1', '0.2'])
        const repo = new FactsRepository()
        const [facts, empty] = await repo.windows(tx, projectId, [period, dates.months(1, 2)])
        const filter = parseAnalytics(String(projectId), {
            start: period.from.toISOString(), end: new Date(period.to.getTime() - 1).toISOString()
        })
        const summary = await turnover(tx, filter)
        const analytics = await spending(tx, filter)
        expect(facts.expense.toFixed(2)).toBe('0.30')
        expect(facts.expense.toFixed()).toBe(summary.expense)
        expect(summary.expense).toBe(analytics.comparison.expense.current)
        expect(Number(analytics.metrics.averageCheck)).toBe(1.1)
        expect(facts.groups.get(null)?.count).toBe(3)
        expect(facts.groups.get(null)?.largest.toFixed()).toBe('0.2')
        expect(empty.expense.isZero()).toBe(true)
        const category = await tx.category.create({ data: { projectId, title: 'New' } })
        await tx.transaction.update({ where: { id: purchase.id }, data: { categoryId: category.id } })
        const [changed] = await repo.windows(tx, projectId, [period])
        expect(changed.groups.get(category.id)?.gross.toFixed()).toBe('0.1')
        expect(facts.groups.has(category.id)).toBe(false)
        throw rollback
    }, { isolationLevel: 'RepeatableRead' })).rejects.toBe(rollback)
})
