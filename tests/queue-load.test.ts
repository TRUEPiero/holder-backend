import { afterAll, expect, test } from 'bun:test'
import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
afterAll(() => db.$disconnect())

test('B08 two workers drain 500 subscriptions and 26 schedules within two minutes', async () => {
    const owner = await db.user.create({ data: {
        name: 'Owner', email: crypto.randomUUID() + '@example.test', password: 'unused'
    } })
    const projects = await db.project.createManyAndReturn({
        data: Array.from({ length: 500 }, (_, i) => ({ title: 'Queue ' + i, ownerId: owner.id })),
        select: { id: true }
    })
    const now = new Date(Date.UTC(new Date().getUTCFullYear() + 2, 0, 1, 8, owner.id % 60))
    await db.dailySubscription.createMany({ data: projects.map(({ id }) => ({
        userId: owner.id, projectId: id, recipient: String(owner.id), enabled: true, nextRunAt: now
    })) })
    const nextStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1))
    const anchor = new Date(Date.UTC(now.getUTCFullYear() - 1, 11, 1))
    const ids = []
    for (const { id: projectId } of projects.slice(0, 26)) {
        const { id: cashboxId } = await db.cashbox.create({ data: { projectId, title: 'Queue' } })
        const budget = await db.cashboxBudget.create({ data: {
            cashboxId, amount: '100', title: 'Queue', startDate: anchor, endDate: new Date(+nextStart - 1)
        } })
        const schedule = await db.budgetSchedule.create({ data: {
            projectId, cashboxId, sourceCashboxId: budget.id, key: 'one', fingerprint: 'one',
            creatorId: owner.id, executorId: owner.id, baseAmount: '100', carryEnabled: false,
            anchor, nextStart, firstStart: nextStart, frequency: 'month', mode: 'calendar'
        } })
        ids.push(schedule.id)
    }
    const start = performance.now()
    const worker = (mode = 'drain') => Bun.spawn(
        ['bun', 'tests/queue-worker.ts', now.toISOString(), mode],
        { stdout: 'ignore', stderr: 'inherit' }
    ).exited
    expect(await worker('first-batch')).toBe(0)
    const pending = await db.dailySubscription.count({ where: { userId: owner.id, nextRunAt: now } })
    expect(pending).toBeGreaterThan(0)
    expect(pending).toBeLessThan(500)
    expect(await Promise.all([worker(), worker()])).toEqual([0, 0])
    expect(await worker()).toBe(0)
    const elapsed = performance.now() - start
    console.info('B08 elapsedMs', elapsed)
    expect(elapsed).toBeLessThan(120000)
    expect(await db.dailyDelivery.count({ where: { subscription: { userId: owner.id } } })).toBe(500)
    expect(await db.budgetRun.count({ where: { scheduleId: { in: ids } } })).toBe(26)
    await db.dailySubscription.updateMany({ where: { userId: owner.id }, data: { enabled: false } })
    await db.budgetSchedule.updateMany({ where: { id: { in: ids } }, data: { enabled: false } })
}, 135000)
