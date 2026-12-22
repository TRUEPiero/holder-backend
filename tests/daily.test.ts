import { test, expect, afterAll, spyOn } from 'bun:test'
import { assertTestTargets } from './guard'
import { budgetInsights } from '../modules/project/src/modules/budget/insights'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { container } = await import('../modules/containers')
afterAll(() => db.$disconnect())

const now = new Date('2025-01-01T03:00:00Z')
const start = new Date('2024-12-30T19:00:00Z')
const end = new Date('2024-12-31T18:59:59.999Z')
const budget = { startDate: new Date('2025-01-01'), endDate: new Date('2025-01-03'), isActive: true }

async function fixture() {
    const owner = await db.user.create({ data: {
        email: crypto.randomUUID() + '@example.test', password: 'unused', name: 'Owner'
    } })
    const recipient = String(70000000 + owner.id)
    await db.user.update({ where: { id: owner.id }, data: { telegramId: recipient } })
    const actor = await container.userService.getById(owner.id)
    const project = await db.project.create({ data: { title: 'Family', ownerId: owner.id } })
    const projectId = project.id
    const box = (title: string) => db.cashbox.create({ data: { title, projectId, createdAt: start } })
    const a = await box('Card')
    const b = await box('Cash')
    return { actor, recipient, projectId, a, b, userId: owner.id }
}

test('BF16 concurrent creation, stale Telegram revision and isolation', async () => {
    const f = await fixture()
    const { userId, projectId, recipient } = f
    const service = container.subscriptions
    const save = () => service.settings(userId, projectId, {
        version: 0, enabled: true, localTime: '08:00', zone: 'Asia/Yekaterinburg'
    })
    expect((await service.settings(userId, projectId)).data.version).toBe(0)
    const results = await Promise.allSettled([save(), save()])
    expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1)
    await expect(save()).rejects.toThrow('VERSION_CONFLICT')
    expect(await service.save(userId, recipient, { projectId, revision: 1, time: '11:59', zone: 'UTC' })).toBe(true)
    await expect(service.settings(userId, projectId, { version: 1, enabled: false })).rejects.toThrow('VERSION_CONFLICT')
    await expect(service.settings((await fixture()).userId, projectId)).rejects.toThrow('ACCESS_DENIED')
    expect((await service.settings(userId, projectId, { version: 2, enabled: false })).data.enabled).toBe(false)
})

async function example() {
    const f = await fixture()
    const { projectId, actor, a, b } = f
    const service = container.transferService
    const tags = await Promise.all(['One', 'Two'].map(title => container.catalog.tag(projectId, actor, title)))
    const first = await service.transferWithExternal(projectId, a.id, { type: 'income', amount: '500' }, actor)
    for (const amount of ['100', '80', '60', '40']) {
        const category = await container.catalog.create(projectId, actor, { title: 'Group ' + amount })
        const leg = await service.transferWithExternal(projectId, a.id, {
            type: 'expense', amount, categoryId: category.id, tagIds: tags.map(tag => tag.id), description: 'private'
        }, actor)
        if (amount === '80') await service.cancelTransaction(leg.id, actor, a.id, projectId)
    }
    await service.transferMoneyBetweenCashbox(projectId, a.id, { to: b.id, amount: 50 }, actor)
    await db.transaction.updateMany({ where: { authorId: f.userId }, data: { createdAt: end } })
    await db.transaction.update({ where: { id: first.id }, data: { createdAt: start } })
    const today = await service.transferWithExternal(projectId, a.id, { type: 'income', amount: '20' }, actor)
    await db.transaction.update({ where: { id: today.id }, data: { createdAt: now } })
    await db.cashboxBudget.create({ data: { cashboxId: a.id, amount: '90', ...budget } })
    await db.cashbox.update({ where: { id: b.id }, data: { archivedAt: now } })
    return f
}

test('D02 D04–D06 reference summary, permissions and UTC budget days', async () => {
    const f = await example()
    const filter = { projectId: f.projectId, start, end, cashboxIds: undefined, includeClassification: true }
    const summary = await container.projectSummaryService.get(f.actor, filter)
    expect(summary).toMatchObject({ income: '500', expense: '200', balance: '300' })
    expect(summary.expensesByCategory?.map(g => g.amount)).toEqual(['100','0','60','40'])
    expect(budgetInsights(budget, { amount: '90', remaining: '90', spent: '0' }, now).dailyRecommendation).toBe('30')
    const empty = await fixture()
    await expect(container.projectSummaryService.get(empty.actor, filter)).rejects.toThrow()
    expect(await container.projectSummaryService.get(empty.actor, { ...filter, projectId: empty.projectId }))
        .toMatchObject({ income: '0', expense: '0', balance: '0' })
})

test('D01 D07 migration defaults to off and enforces a single delivery across revisions', async () => {
    const { userId, projectId, recipient } = await fixture()
    expect(await db.dailySubscription.count({ where: { userId } })).toBe(0)
    const sub = await db.dailySubscription.create({ data: { userId, projectId, recipient } })
    expect(sub).toMatchObject({ enabled: false, zone: 'UTC', localTime: '08:00', nextRunAt: null })
    const data = { subscriptionId: sub.id, reportDate: start, revision: 1, nextAttemptAt: end, expiresAt: now }
    await db.dailyDelivery.create({ data })
    await expect(Promise.resolve(db.dailyDelivery.create({ data: { ...data, revision: 2 } }))).rejects.toMatchObject({ code: 'P2002' })
    await db.dailyDelivery.updateMany({ where: { subscriptionId: sub.id }, data: { status: 'skipped' } })
})

test('D01–D03 first occurrence, spring gap, year and local day boundaries', async () => {
    const { calendar, validSchedule } = await import('../modules/bot/daily/calendar')
    const ekb = calendar('Asia/Yekaterinburg')
    expect(ekb.window(now)).toMatchObject({ start, end, reportDate: new Date('2024-12-31') })
    expect(ekb.today(now, '08:00')).toEqual(now)
    expect(ekb.next(now, '08:00')).toEqual(new Date('2025-01-02T03:00Z'))
    const zone = calendar('Europe/Berlin')
    for (const [date, hours, utc] of [['2025-03-30',23,'01:00'], ['2025-10-26',25,'00:30']] as const) {
        const midnight = new Date(date)
        expect(zone.next(midnight,'02:30')).toEqual(new Date(date + 'T' + utc + 'Z'))
        const range = zone.window(new Date(+midnight + 86400000))
        expect(+range.end + 1 - +range.start).toBe(hours * 3600000)
    }
    expect(validSchedule('25:00','UTC')).toBe(false)
    expect(validSchedule('08:00','Invalid/Zone')).toBe(false)
    expect(validSchedule('11:59','Asia/Yekaterinburg')).toBe(true)
})

test('D04–D06 yesterday, closed account, live budget and refunds', async () => {
    const { snapshot } = await import('../modules/bot/daily/snapshot')
    const zone = 'Asia/Yekaterinburg'
    const f = { ...await example(), zone }
    const report = await snapshot(f, now)
    expect(report).toMatchObject({ date: '2024-12-31', income: '500', expense: '200', balance: '300' })
    expect(report.top.map(g => g.amount)).toEqual(['100','60','40'])
    expect(report.budgets).toEqual([{ title: 'Card', remaining: '90', dailyRecommendation: '30' }])
    const service = container.transferService
    const leg = await service.transferWithExternal(f.projectId, f.a.id, { type: 'expense', amount: '91' }, f.actor)
    await db.transaction.update({ where: { id: leg.id }, data: { createdAt: now } })
    expect((await snapshot(f, now)).budgets[0]).toMatchObject({ remaining: '-1', dailyRecommendation: '0' })
    const [refund] = await service.cancelTransaction(leg.id, f.actor, f.a.id, f.projectId)
    await db.transaction.update({ where: { id: refund.id }, data: { createdAt: now } })
    expect((await snapshot(f, now)).budgets).toEqual(report.budgets)
    const empty = await fixture()
    await db.cashbox.update({ where: { id: empty.a.id }, data: { balance: '7' } })
    expect(await snapshot({ ...empty, zone }, now)).toMatchObject({ income: '0', expense: '0', balance: '7', top: [], budgets: [] })
})

test('D04 D06 localized plain text, equal categories and numbered budget lines', async () => {
    const { snapshot } = await import('../modules/bot/daily/snapshot')
    const { formatReport } = await import('../modules/bot/daily/format')
    const f = await example()
    await db.transaction.updateMany({ where: { authorId: f.userId, amount: '60' }, data: { amount: '100' } })
    const report = await snapshot({ ...f, zone: 'Asia/Yekaterinburg' }, now)
    expect(report.top.map(g => g.title)).toEqual(['Group 100','Group 60','Group 40'])
    const [empty] = formatReport({ ...report, locale: 'en', top: [], budgets: [] })
    expect(empty).toContain('No expenses')
    expect(empty).toContain('No active budgets')
    const budgets = Array.from({ length: 250 }, (_, i) => ({ ...report.budgets[0], title: 'Card#' + i }))
    const parts = formatReport({ ...report, title: '<name>\nline', budgets })
    expect(parts[0]).toContain('<name> line')
    expect(parts[0]).toContain('Бюджеты на сегодня')
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('').match(/Card#/g)).toHaveLength(250)
    expect(parts.join('')).not.toContain('private')
    parts.forEach((s,i) => {
        expect(s.startsWith((i+1) + '/' + parts.length)).toBe(true)
        expect(s.length).toBeLessThanOrEqual(4096)
    })
})

async function subscribe() {
    const f = await fixture()
    const sub = await db.dailySubscription.create({ data: {
        userId: f.userId, projectId: f.projectId, recipient: f.recipient, enabled: true,
        zone: 'Asia/Yekaterinburg', nextRunAt: new Date('2024-12-26T03:00Z')
    } })
    return { ...f, sub }
}

test('D07 two processes, missed days, expired preparation, changed zone and same report date', async () => {
    const { claimDelivery, plan } = await import('../modules/bot/daily/queue')
    const { sub } = await subscribe()
    // A distinct test minute allows the shared JobRun table to survive repeated suite runs.
    const clock = new Date(+now + sub.id * 60000)
    const run = async () => {
        const child = Bun.spawn(['bun','tests/daily-process.ts',clock.toISOString(),String(sub.id)], { stdout: 'pipe' })
        expect(await child.exited).toBe(0)
        return new Response(child.stdout).text()
    }
    const results = await Promise.all([run(), run()])
    expect(results.join('').match(/ACCEPTED/g)).toHaveLength(1)
    expect(await run()).not.toContain('ACCEPTED')
    const where = { subscriptionId: sub.id }
    const [row] = await db.dailyDelivery.findMany({ where })
    expect(row.reportDate).toEqual(new Date('2024-12-31'))
    expect(await claimDelivery(row.id, clock)).toBeNull()
    expect(row).toMatchObject({ status: 'sent', sentParts: 1, parts: [] })
    const interrupted = await queued()
    const previous = await claimDelivery(interrupted.id, clock)
    expect(previous?.claim).toBeTruthy()
    await db.dailyDelivery.update({ where: { id: interrupted.id }, data: { leaseUntil: clock } })
    const resumed = await claimDelivery(interrupted.id, clock)
    expect(resumed?.claim).toBeTruthy()
    expect(resumed?.claim).not.toBe(previous?.claim)
    await db.dailySubscription.update({ where: { id: sub.id }, data: {
        revision: 2, zone: 'UTC', nextRunAt: new Date('2025-01-01T08:00Z')
    } })
    await db.$transaction(tx => plan(tx, new Date('2025-01-01T09:00Z')))
    expect(await db.dailyDelivery.count({ where })).toBe(1)
    expect(await claimDelivery(row.id, clock)).toBeNull()
}, 20000)

async function queued(parts: string[] = []) {
    const f = await subscribe()
    const row = await db.dailyDelivery.create({ data: {
        subscriptionId: f.sub.id, reportDate: new Date('2024-12-31'), revision: 1, parts,
        partCount: parts.length, nextAttemptAt: now, expiresAt: new Date('2025-01-01T19:00Z')
    } })
    const where = { id: row.id }
    return { ...f, id: row.id, read: () => db.dailyDelivery.findUniqueOrThrow({ where }) }
}

const { deliver } = await import('../modules/bot/daily/delivery')
const { GrammyError } = await import('grammy')
function rejected(error_code: number) {
    return new GrammyError('test', { ok: false, error_code, description: 'test',
        parameters: { retry_after: 70 } }, 'sendMessage', {})
}

test('D01 D07 concurrent delivery and restart send one snapshot to its owner', async () => {
    const f = await queued()
    const sends: string[] = []
    const send = async (recipient: string, text: string) => {
        expect(text).toContain('2024-12-31')
        sends.push(recipient)
    }
    const run = () => deliver(f.id, send, () => now)
    await Promise.all([run(), run()])
    await run()
    expect(sends).toEqual([f.recipient])
    expect(await f.read()).toMatchObject({ status: 'sent', parts: [], sentParts: 1 })
})

test('D08 stop on revoked access, archived project, new recipient, revision or disable', async () => {
    const other = await fixture()
    let calls = 0
    for (const change of ['access','archived','binding','revision','off']) {
        const f = await queued(['first','second'])
        await deliver(f.id, async () => {
            calls++
            if (change === 'binding') await db.user.update({ where: { id: f.userId }, data: { telegramId: null } })
            else if (change === 'access' || change === 'archived') await db.project.update({
                where: { id: f.projectId }, data: change === 'access' ? { ownerId: other.userId } : { archivedAt: now }
            })
            else await db.dailySubscription.update({
                where: { id: f.sub.id }, data: change === 'off' ? { enabled: false } : { revision: 2 }
            })
        }, () => now)
        expect(await f.read()).toMatchObject({ status: 'skipped', parts: [], sentParts: 1 })
    }
    expect(calls).toBe(5)
})

test('D09 429 respects retry_after and resumes only the unconfirmed part', async () => {
    const f = await queued(['one','two'])
    const sent: string[] = []
    const run = (offset: number) => deliver(f.id, async (_, text) => {
        sent.push(text)
        if (sent.length === 2) throw rejected(429)
    }, () => new Date(+now + offset))
    await run(0)
    expect(await f.read()).toMatchObject({ status: 'retry', sentParts: 1, nextAttemptAt: new Date(+now+70000) })
    await run(69999)
    expect(sent).toEqual(['one','two'])
    await run(70000)
    expect(sent).toEqual(['one','two','two'])
    expect(await f.read()).toMatchObject({ status: 'sent', sentParts: 2, parts: [] })
})

test('D09 blocked, unknown, exhausted retries, expired leases and day boundary', async () => {
    const { recover } = await import('../modules/bot/daily/queue')
    for (const [code, status, attempts] of [[403,'skipped',1],[0,'unknown',1],[429,'failed',3]] as const) {
        const f = await queued(['text'])
        let count = 0
        for (let i=0; i<5; i++) await deliver(f.id, async () => {
            count++
            throw code ? rejected(code) : new Error('timeout')
        }, () => new Date(+now + i*120000))
        expect(count).toBe(attempts)
        expect(await f.read()).toMatchObject({ status, parts: [] })
        if (code === 403) expect((await db.dailySubscription.findUniqueOrThrow({ where: { id: f.sub.id } })).enabled).toBe(false)
    }
    const lost = await queued(['text'])
    const expired = await queued(['text'])
    await db.dailyDelivery.update({ where: { id: lost.id }, data: { status: 'sending', leaseUntil: now } })
    await recover(new Date('2025-01-01T19:00Z'))
    expect(await lost.read()).toMatchObject({ status: 'unknown', parts: [] })
    expect(await expired.read()).toMatchObject({ status: 'skipped', parts: [] })
})

test('D09 telemetry omits recipient and content, shutdown stops work', async () => {
    const { startDailyWorker } = await import('../modules/bot/daily/delivery')
    const f = await queued(['private 100000'])
    const log = spyOn(console, 'info').mockImplementation(() => {})
    try {
        await deliver(f.id, async () => { throw Error('private 100000') }, () => now)
        expect(log.mock.calls).toEqual([['[daily]', f.id, 'unknown', 1, 'TRANSPORT']])
        let sends = 0
        const stop = startDailyWorker(async () => { sends++ })
        await stop()
        expect(sends).toBe(0)
    } finally { log.mockRestore() }
}, 15000)
