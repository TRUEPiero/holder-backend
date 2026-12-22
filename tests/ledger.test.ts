import { test, expect, afterAll, spyOn } from 'bun:test'
import { assertTestTargets } from './guard'
import { GrammyError } from 'grammy'
import { Elysia } from 'elysia'
assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { container } = await import('../modules/containers')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const api = new Elysia().onError(errorHandler).use(users).use(projects)
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(async () => {
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})
const email = crypto.randomUUID() + '@example.test'
const password = 'ledger-test'
const owner = await db.user.create({ data: { name: 'Owner', email, password: await Bun.password.hash(password) } })
const user = await container.userService.getById(owner.id)
let cookie = ''
function request(path: string, body?: object | string, key?: string, method = body ? 'POST' : 'GET') {
    return api.handle(new Request('http://localhost' + path, {
        method, headers: { cookie, 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
        body: typeof body === 'string' ? body : JSON.stringify(body)
    }))
}
cookie = (await request('/auth/login', { email, password })).headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
async function fixture() {
    const { id } = await db.project.create({ data: { title: 'Ledger', ownerId: owner.id } })
    const [a, b] = await Promise.all(['A','B'].map(title => db.cashbox.create({ data: { title, projectId: id } })))
    const path = '/project/' + id + '/cashbox/' + a.id + '/transaction'
    const balance = async (box = a) => (await db.cashbox.findUniqueOrThrow({ where: { id: box.id } })).balance.toFixed()
    return { id, a, b, path, balance }
}

test('BF16 and F16 personal HTTP settings, atomic replay and worker lease', async () => {
    const { id, path, b } = await fixture()
    const root = '/project/' + id
    const daily = root + '/daily-summary'
    const alerts = root + '/operation-notifications'
    const put = (url: string, body: object) => request(url, body, undefined, 'PUT')
    const schedule = { enabled: true, version: 0, zone: 'Asia/Yekaterinburg', localTime: '08:00' }
    const subscriptions = [{ channel: 'telegram', event: 'posted' }]
    const on = { version: 0, subscriptions }
    const recipient = String(90000000 + owner.id)
    expect(await (await request(daily)).json()).toMatchObject({ data: { enabled: false, version: 0 } })
    expect((await put(daily, schedule)).status).toBe(409)
    expect((await put(alerts, on)).status).toBe(409)
    await db.user.update({ where: { id: owner.id }, data: { telegramId: recipient } })
    try {
        expect((await put(daily, { ...schedule, localTime: '12:00' })).status).toBe(422)
        expect((await put(daily, schedule)).status).toBe(200)
        expect((await put(daily, schedule)).status).toBe(409)
        expect(await container.subscriptions.get(owner.id, id)).toMatchObject({ revision: 1, zone: schedule.zone })
        expect(await (await request(alerts)).json()).toMatchObject({ data: {
            version: 0, subscriptions: [], channels: ['telegram'], supportedEvents: ['posted']
        } })
        expect((await put(alerts, { ...on, recipient })).status).toBe(422)
        expect((await put(alerts, { ...on, subscriptions: [...subscriptions, ...subscriptions] })).status).toBe(422)
        const results = await Promise.all([put(alerts, on), put(alerts, on)])
        expect(results.map(r => r.status).sort()).toEqual([200, 409])
        const key = crypto.randomUUID()
        const pay = () => request(path + '/transfer', { to: b.id, amount: '12.30', description: 'private' }, key)
        expect((await pay()).status).toBe(200)
        expect((await pay()).status).toBe(200)
        const where = { subscription: { projectId: id } }
        const rows = await db.operationDelivery.findMany({ where })
        expect(rows).toHaveLength(1)
        const sent: string[] = []
        const send = async (target: string, text: string) => {
            expect(target).toBe(recipient)
            sent.push(text)
        }
        const worker = container.operationWorker
        await Promise.all([worker.deliver(rows[0].id, send), worker.deliver(rows[0].id, send)])
        expect(sent).toHaveLength(1)
        expect(sent[0]).toContain('12.3')
        expect(sent[0]).not.toContain('private')
        const post = async () => {
            const leg = await container.transferService.transferWithExternal(id, b.id, { type: 'expense', amount: '1' }, user)
            return db.operationDelivery.findFirstOrThrow({ where: { transfer: { expenseId: leg.id } } })
        }
        const lost = await post()
        await worker.deliver(lost.id, async () => { throw Error('timeout') })
        expect(await db.operationDelivery.findUnique({ where: { id: lost.id } })).toMatchObject({ status: 'uncertain' })
        const retry = await post()
        await worker.deliver(retry.id, async () => {
            throw new GrammyError('test', { ok: false, error_code: 429, description: 'test',
                parameters: { retry_after: 70 } }, 'sendMessage', {})
        })
        const pending = await db.operationDelivery.findUniqueOrThrow({ where: { id: retry.id } })
        expect(pending.status).toBe('pending')
        expect(+pending.nextAttemptAt - +retry.createdAt).toBeGreaterThanOrEqual(69000)
        const blocked = await post()
        await worker.deliver(blocked.id, async () => {
            throw new GrammyError('test', { ok: false, error_code: 403, description: 'blocked' }, 'sendMessage', {})
        })
        expect(await db.operationDelivery.findUnique({ where: { id: blocked.id } })).toMatchObject({ status: 'failed' })
        const race = await post()
        const run = async () => {
            const child = Bun.spawn(['bun', 'tests/operation-worker-process.ts', String(race.id)], { stdout: 'pipe' })
            expect(await child.exited).toBe(0)
            return new Response(child.stdout).text()
        }
        const output = await Promise.all([run(), run()])
        expect(output.join('').match(/ACCEPTED/g)).toHaveLength(1)
        expect(await run()).not.toContain('ACCEPTED')
        const stale = await post()
        expect((await put(alerts, { version: 1, subscriptions: [] })).status).toBe(200)
        await worker.deliver(stale.id, send)
        expect(sent).toHaveLength(1)
        const other = await fixture()
        expect(await (await request('/project/' + other.id + '/operation-notifications')).json())
            .toMatchObject({ data: { version: 0, subscriptions: [] } })
        expect(await (await request(daily)).json()).toMatchObject({ data: { enabled: true, version: 1 } })
    } finally {
        await db.user.update({ where: { id: owner.id }, data: { telegramId: null } })
    }
}, 30000)

test('F16 Telegram, favorites, cancellation, rollback and lost worker lease', async () => {
    const { id, a, balance } = await fixture()
    const recipient = String(owner.id + 90000000)
    await db.user.update({ where: { id: owner.id }, data: { telegramId: recipient } })
    try {
        await container.operationAlerts.settings(owner.id, id, { version: 0, enabled: true })
        const where = { subscription: { projectId: id } }
        const { transactionServiveTg: bot } = await import('../modules/bot/entities/transaction/service')
        await bot.moneyTransfer({ session: { user_id: owner.id, project_id: id, cashbox_id: a.id,
            entityData: { type: 'income', amount: '20' } } } as Parameters<typeof bot.moneyTransfer>[0])
        const favorite = await container.favorites.create(id, user, {
            title: 'Coffee', type: 'expense', amount: '5', cashboxId: a.id
        }, crypto.randomUUID())
        const service = container.transferService
        await service.applyFavorite(id, favorite.id, user, { version: favorite.version }, crypto.randomUUID())
        const expense = await db.transaction.findFirstOrThrow({ where: { cashboxId: a.id, type: 'expense' } })
        await service.cancelTransaction(expense.id, user, a.id, id)
        expect(await db.operationDelivery.count({ where })).toBe(2)
        const { OperationRepository } = await import('../modules/project/src/modules/operation-alerts/repository')
        const failure = spyOn(OperationRepository.prototype, 'enqueue').mockImplementationOnce(() => { throw Error('enqueue') })
        try {
            await expect(service.transferWithExternal(id, a.id, { type: 'expense', amount: '10' }, user)).rejects.toThrow('enqueue')
        } finally { failure.mockRestore() }
        expect(await balance()).toBe('20')
        expect(await db.transaction.count({ where: { cashboxId: a.id } })).toBe(3)
        const [lost, pending] = await db.operationDelivery.findMany({ where })
        await db.operationDelivery.update({ where: { id: lost.id }, data: { status: 'sending', leaseUntil: new Date(0) } })
        await new OperationRepository(db).ready(new Date())
        expect(await db.operationDelivery.findUnique({ where: { id: lost.id } })).toMatchObject({ status: 'uncertain' })
        await db.user.update({ where: { id: owner.id }, data: { telegramId: null } })
        await container.operationWorker.deliver(pending.id, async () => { throw Error('unexpected delivery') })
        expect(await db.operationDelivery.findUnique({ where: { id: pending.id } })).toMatchObject({ status: 'skipped' })
    } finally {
        await db.user.update({ where: { id: owner.id }, data: { telegramId: null } })
    }
})

test('F05 unknown linkage and archived destination prevent reuse', async () => {
    const { id, a, b, path } = await fixture()
    const service = container.transferService
    await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: '2' }, user)
    const read = async () => (await request(path + '/')).json()
    expect(await read()).toMatchObject({ data: [{ operationKind: 'transfer', canRepeat: true }] })
    await db.cashbox.update({ where: { id: b.id }, data: { archivedAt: new Date() } })
    expect(await read()).toMatchObject({ data: [{ canRepeat: false }] })
    const foreign = await fixture()
    const write = (type: 'income' | 'expense', cashboxId: number) =>
        db.transaction.create({ data: { cashboxId, type, authorId: owner.id, amount: '1' } })
    const expense = await write('expense', a.id)
    const income = await write('income', foreign.a.id)
    await db.transfer.create({ data: { expenseId: expense.id, incomeId: income.id } })
    try {
        expect(await read()).toMatchObject({ data: expect.arrayContaining([expect.objectContaining({
            id: expense.id, operationKind: 'unknown', canRepeat: false, destinationCashboxId: null
        })]) })
    } finally {
        await db.transfer.delete({ where: { expenseId: expense.id } })
        await db.transaction.deleteMany({ where: { id: { in: [expense.id, income.id] } } })
    }
})

test('Legacy numeric HTTP input and response envelopes', async () => {
    const { path, b } = await fixture()
    const income = await request(path + '/external', { type: 'income', amount: 10 })
    expect(income.status).toBe(200)
    expect(await income.json()).toMatchObject({ data: { amount: '10', type: 'income' } })
    const pair = await request(path + '/transfer', { to: b.id, amount: 2 })
    expect(await pair.json()).toMatchObject({ data: [{ amount: '2', type: 'expense' }, { amount: '2', type: 'income' }] })
    const history = await request(path + '/')
    expect(await history.json()).toMatchObject({ data: expect.any(Array) })
})

test('T03 concurrent replay and incompatible body', async () => {
    const { path, balance } = await fixture()
    const key = crypto.randomUUID()
    const post = (amount: number) => request(path + '/external', { type: 'expense', amount }, key)
    const [first, second] = await Promise.all([post(3), post(3)])
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual(await second.json())
    expect((await post(4)).status).toBe(409)
    expect(await balance()).toBe('-3')
})

test('T04 a concurrent cancellation compensates the transfer exactly once', async () => {
    const { id, a, b, balance } = await fixture()
    const service = container.transferService
    const [expense, income] = await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 25 }, user)
    const results = await Promise.allSettled([expense, income].map(leg =>
        service.cancelTransaction(leg.id, user, leg.cashboxId, id)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    await expect(service.cancelTransaction(expense.id, user, a.id, id)).rejects.toThrow('TRANSACTIONS_ALREADY_CANCELED')
    expect(await db.transaction.count({ where: { cashbox: { projectId: id } } })).toBe(4)
    expect([await balance(), await balance(b)]).toEqual(['0','0'])
})

test('T11 exact HTTP literal and bot text, no rounding on invalid inputs', async () => {
    const { transactionServiveTg: bot } = await import('../modules/bot/entities/transaction/service')
    const { id, a, path, balance } = await fixture()
    const post = (raw: string) => request(path + '/external', '{"type":"income","amount":' + raw + '}')
    expect((await post('0.10')).status).toBe(200)
    await bot.moneyTransfer({ session: { user_id: owner.id, project_id: id, cashbox_id: a.id,
        entityData: { type: 'income', amount: '0.20' } } } as Parameters<typeof bot.moneyTransfer>[0])
    expect(await balance()).toBe('0.3')
    expect((await post('0.123456789012345678901234567891')).status).toBe(200)
    for (const raw of ['0','-1','1e35','1e-31','"NaN"']) expect((await post(raw)).ok).toBe(false)
    expect(await balance()).toBe('0.423456789012345678901234567891')
})

test('T04 rollback when second compensating entry fails', async () => {
    const { id, a, b, balance } = await fixture()
    const service = container.transferService
    const [leg] = await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 25 }, user)
    // Reject only the reverse debit on this test account.
    await db.$executeRaw`ALTER TABLE "transaction" ADD CONSTRAINT test_reversal CHECK (type <> 'expense') NOT VALID`
    try {
        await expect(service.cancelTransaction(leg.id, user, a.id, id)).rejects.toThrow()
        expect(await balance()).toBe('-25')
        expect(await balance(b)).toBe('25')
        expect(await db.transaction.count({ where: { cashbox: { projectId: id } } })).toBe(2)
        expect((await db.transfer.findUniqueOrThrow({ where: { expenseId: leg.id } })).cancelAt).toBeNull()
    } finally { await db.$executeRaw`ALTER TABLE "transaction" DROP CONSTRAINT test_reversal` }
})

test('T10 archived accounts and projects retain history without further writes', async () => {
    const { id, a, b, path } = await fixture()
    expect((await request(path + '/external', { type: 'income', amount: 10 })).ok).toBe(true)
    await db.cashboxBudget.create({ data: { cashboxId: a.id, title: 'History', description: '', amount: 5,
        startDate: new Date(0), endDate: new Date(1) } })
    await container.cashboxService.delete(a.id, user, id)
    expect(await container.cashboxService.getByProject(id, user)).toHaveLength(1)
    expect((await request(path + '/external', { type: 'income', amount: 10 })).ok).toBe(false)
    await container.projectService.delete(id, user)
    await expect(container.cashboxService.getById(b.id, user, id)).rejects.toThrow()
    await expect(Promise.resolve(db.user.delete({ where: { id: owner.id } }))).rejects.toThrow()
    const history = await db.cashbox.findUniqueOrThrow({ where: { id: a.id }, include: { transactions: true, plans: true } })
    expect(history.plans).toHaveLength(1)
    expect(history.transactions.map(t => t.authorId)).toEqual([owner.id])
    expect(history.balance.toString()).toBe('10')
})

test('T13 comments on both legs, invalid type rejected before debit', async () => {
    const { b, path, balance } = await fixture()
    const description = 'Example'
    await request(path + '/external', { type: 'income', amount: 10, description })
    const result = await request(path + '/transfer', { to: b.id, amount: 2, description })
    expect(await result.json()).toMatchObject({ data: [{ description }, { description }] })
    expect((await request(path + '/transfer', { to: b.id, amount: 2, description: {} })).ok).toBe(false)
    expect(await balance()).toBe('8')
    expect(await (await request(path + '/')).json()).toMatchObject({ data: [{ description }, { description }] })
})

test('event write failure rolls back the payment and releases its replay key', async () => {
    const { LedgerRepository } = await import('../modules/project/src/modules/transaction/repositories/ledger')
    const { spyOn } = await import('bun:test')
    const { id, a, balance, path } = await fixture()
    const key = crypto.randomUUID()
    const send = () => request(path + '/external', { type: 'income', amount: 5 }, key)
    const failure = spyOn(LedgerRepository.prototype, 'enqueue').mockImplementationOnce(() => {
        throw new Error('event unavailable')
    })
    try {
        expect((await send()).status).toBe(500)
        expect(failure).toHaveBeenCalledTimes(1)
    } finally {
        failure.mockRestore()
    }
    expect(await balance()).toBe('0')
    expect(await db.transaction.count({ where: { cashboxId: a.id } })).toBe(0)
    expect(await db.ledgerRequest.count({ where: { authorId: owner.id, key } })).toBe(0)
    expect(await db.balanceEvent.count({ where: { projectId: id } })).toBe(0)

    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(200)
    expect(await balance()).toBe('5')
    expect(await db.transaction.count({ where: { cashboxId: a.id } })).toBe(1)
    expect(await db.balanceEvent.count({ where: { projectId: id } })).toBe(1)
})

test('T14 outage after commit retries delivery only and rollback leaves no event', async () => {
    const { processBalance } = await import('../modules/events/src/balance')
    const { id, a, balance, path } = await fixture()
    const key = crypto.randomUUID()
    const send = () => request(path + '/external', { type: 'expense', amount: 5 }, key)
    await redis.set('project:' + id, 'old')
    redis.destroy()
    let response: Response
    try {
        response = await send()
        expect(response.status).toBe(200)
        expect(await (await send()).json()).toEqual(await response.json())
    } finally { await redis.connect() }
    const event = await db.balanceEvent.findFirstOrThrow({ where: { projectId: id } })
    await processBalance(event.id, async () => { throw Error('Telegram offline') })
    const pending = await db.balanceEvent.findUniqueOrThrow({ where: { id: event.id } })
    expect(pending.state).toBe('pending')
    await db.balanceEvent.update({ where: { id: event.id }, data: { nextAt: new Date(0) } })
    await Promise.all([processBalance(event.id), processBalance(event.id)])
    expect(await redis.get('project:' + id)).toBeNull()
    expect(await db.balanceEvent.findUnique({ where: { id: event.id } })).toMatchObject({ state: 'done', attempts: 2 })
    expect(await balance()).toBe('-5')
    await expect(container.transferService.transferMoneyBetweenCashbox(id, a.id, { to: -1, amount: 2 }, user)).rejects.toThrow()
    expect(await db.balanceEvent.count({ where: { projectId: id } })).toBe(1)
})

test('T17 same titles, separate projects and foreign tag rejected', async () => {
    const x = await fixture(), y = await fixture()
    const command = { type: 'income', amount: 1, tag: { title: 'Shared' } }
    for (const f of [x,y]) expect((await request(f.path + '/external', command)).ok).toBe(true)
    const tags = await db.transactionTag.findMany({ where: { projectId: { in: [x.id,y.id] } } })
    expect(tags).toHaveLength(2)
    const foreign = tags.find(t => t.projectId === y.id)!
    const result = await request(x.path + '/external', { ...command, tag: { id: foreign.id, title: 'Shared' } })
    expect(result.status).toBe(404)
    expect(await x.balance()).toBe('1')
})

test('T12/T15 transfers excluded, inclusive boundaries and next-period cancellation', async () => {
    const { id, a, b, path } = await fixture()
    const service = container.transferService
    await service.transferWithExternal(id, a.id, { type: 'income', amount: 100 }, user)
    await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 30 }, user)
    const expense = await service.transferWithExternal(id, a.id, { type: 'expense', amount: 10 }, user)
    const reports = () => request(path + '/tags').then(r => r.json())
    expect(await reports()).toMatchObject({ data: { income: [{ amount: '100' }], expense: [{ amount: '10' }] } })
    const [reverse] = await service.cancelTransaction(expense.id, user, a.id, id)
    expect(await reports()).toMatchObject({ data: { income: [{ amount: '100' }], expense: [{ amount: '0' }] } })
    const start = new Date('2025-01-31T23:59:59.999Z')
    const end = new Date('2025-02-01T00:00:00Z')
    await db.transaction.update({ where: { id: expense.id }, data: { createdAt: start } })
    await db.transaction.update({ where: { id: reverse.id }, data: { createdAt: end } })
    const summary = (from: Date, to: Date) => container.transactionService.getGroupedByTags(id, a.id, {start: from, end: to}, user)
    expect((await summary(start,start)).expense[0].amount).toBe('10')
    expect((await summary(end,end)).expense[0].amount).toBe('-10')
    expect(await (await request('/project/' + id + '/cashbox/' + a.id + '/budget/')).json()).toEqual({ data: null })
    const leg = await service.transferWithExternal(id, a.id, { type: 'expense', amount: 25 }, user)
    await db.cashboxBudget.create({ data: { title: 'Plan', description: '', amount: 100, cashboxId: a.id,
        startDate: leg.createdAt, endDate: new Date(Date.now() + 60000) } })
    await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 30 }, user)
    const budget = await request('/project/' + id + '/cashbox/' + a.id + '/budget/')
    expect(await budget.json()).toMatchObject({ data: { spent: '25', remaining: '75' } })
    expect(await db.balanceEvent.count({ where: { projectId: id, cashboxId: b.id } })).toBe(2)
})

test('T15 both accounts are monitored after transfer and reversal without an active budget', async () => {
    const { id, a, b } = await fixture()
    const { processBalance } = await import('../modules/events/src/balance')
    const { spyOn } = await import('bun:test')
    const monitor = spyOn(container.monitoringService, 'checkBalance')
    const settings = spyOn(container.projectSettingService, 'getAll')
    try {
        const [expense] = await container.transferService.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 5 }, user)
        await container.transferService.cancelTransaction(expense.id, user, a.id, id)
        const events = await db.balanceEvent.findMany({ where: { projectId: id } })
        for (const event of events) await processBalance(event.id)
        expect(monitor.mock.calls.map(call => call[0]).sort()).toEqual([a.id,a.id,b.id,b.id].sort())
        expect(settings).toHaveBeenCalledTimes(4)
    } finally { monitor.mockRestore(); settings.mockRestore() }
})


test('F13 stable five-page export with inclusive boundaries and primary tag', async () => {
    const { id, a, path } = await fixture()
    const tag = await db.transactionTag.create({ data: { projectId: id, title: 'Export' } })
    const createdAt = new Date('2026-01-01T00:00:00Z')
    const entry = { amount: 1, authorId: owner.id, cashboxId: a.id, type: 'expense' as const, createdAt }
    await db.transaction.createMany({ data: [
        ...Array.from({ length: 201 }, () => ({ ...entry, tagId: tag.id })),
        entry, { ...entry, tagId: tag.id, createdAt: new Date(0) }
    ] })
    const time = createdAt.toISOString()
    const url = path + '/?paged=true&limit=50&start=' + time + '&end=' + time + '&tag=' + tag.id
    const ids = new Set<number>()
    let cursor: string | null = null
    for (let i = 0; i < 5; i++) {
        const response = await request(url + (cursor ? '&cursor=' + cursor : ''))
        expect(response.status).toBe(200)
        const page = await response.json() as {data: {id:number}[], nextCursor:string|null}
        expect(page.data.length).toBe(i === 4 ? 1 : 50)
        page.data.forEach(row => ids.add(row.id))
        cursor = page.nextCursor
        if (i === 0) expect((await request(path + '/?cursor=' + cursor)).status).toBe(422)
    }
    expect(cursor).toBeNull()
    expect(ids.size).toBe(201)
})

test('BF02 BF05 each leg links to its own compensation across history pages', async () => {
    const { id, a, b, path } = await fixture()
    const payments = container.transferService
    const income = await payments.transferWithExternal(id, a.id, { type: 'income', amount: '25' }, user)
    const saved = await db.transaction.findUniqueOrThrow({ where: { id: income.id } })
    for (const suffix of ['/', '/?paged=true']) {
        expect(await (await request(path + suffix)).json()).toMatchObject({ data: [{
            operationKind: 'income', amountExact: '25', canRepeat: true, sourceCashboxId: null, destinationCashboxId: a.id,
            id: income.id, createdAt: saved.createdAt.toISOString(), cancellationStatus: 'active',
            originalId: null, compensationId: null
        }] })
    }
    const legs = await payments.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: '10' }, user)
    const reversed = await payments.cancelTransaction(legs[0].id, user, legs[0].cashboxId, id)
    const [refund] = await payments.cancelTransaction(income.id, user, a.id, id)
    for (const original of [...legs, income]) {
        const inverse = original.id === income.id ? refund : reversed.find(r => r.cashboxId === original.cashboxId)
        if (!inverse) throw Error('Missing compensation')
        const url = '/project/' + id + '/cashbox/' + original.cashboxId + '/transaction/?paged=true'
        const history = await (await request(url)).json()
        expect(history).toMatchObject({ data: expect.arrayContaining([
            expect.objectContaining({ id: original.id, canRepeat: false, operationKind: original.id === income.id ? 'income' : 'transfer', sourceCashboxId: original.id === income.id ? null : a.id, destinationCashboxId: original.id === income.id ? a.id : b.id, cancellationStatus: 'cancelled', compensationId: inverse.id, originalId: null }),
            expect.objectContaining({ id: inverse.id, canRepeat: false, operationKind: 'compensation', cancellationStatus: 'compensation', originalId: original.id, compensationId: null })
        ]) })
    }
    const foreign = await fixture()
    const mismatch = await request('/project/' + foreign.id + '/cashbox/' + a.id + '/transaction/')
    expect(mismatch.status).toBe(200)
    expect(await mismatch.json()).toEqual({ data: [] })
})

test('T16.1/2 scoped history cursor and legacy envelope', async () => {
    const { path, a } = await fixture()
    await db.transaction.createMany({data: Array.from({length: 51}, () => ({
        amount: 1, authorId: owner.id, cashboxId: a.id, type: 'income' as const, createdAt: new Date(1000)
    }))})
    const full = await (await request(path + '/')).json() as {data: {id:number}[], nextCursor?: string | null}
    expect(full.nextCursor).toBeUndefined()
    const first = await (await request(path + '/?paged=true')).json() as {data: {id:number}[], nextCursor?: string | null}
    expect(first.data).toHaveLength(50)
    const suffix = '/?cursor=' + first.nextCursor
    const second = await (await request(path + suffix)).json() as {data: {id:number}[], nextCursor?: string | null}
    expect(second.nextCursor).toBeNull()
    const ids = (rows: {id:number}[]) => rows.map(row => row.id).sort()
    expect(ids([...first.data,...second.data])).toEqual(ids(full.data))
    for (const url of [path + '/?cursor=bad',path + '/?limit=201',(await fixture()).path + suffix]) {
        expect((await request(url)).status).toBeGreaterThanOrEqual(400)
    }
})


test('T03/T26 Telegram internal expense credits destination exactly once', async () => {
    const { transactionServiveTg: bot } = await import('../modules/bot/entities/transaction/service')
    const { id, a, b, balance } = await fixture()
    await container.transferService.transferWithExternal(id, a.id, { amount: 10, type: 'income' }, user)
    const input = {
        from: {id: owner.id}, update: {update_id: 123},
        session: { user_id: owner.id, project_id: id, cashbox_id: a.id,
            entityData: { type: 'expense', amount: '2', itemId: b.id } }
    } as Parameters<typeof bot.moneyTransfer>[0]
    await bot.moneyTransfer(input)
    await bot.moneyTransfer(input)
    expect(await balance()).toBe('8')
    expect(await balance(b)).toBe('2')
})

function budgetPeriod() {
    const start = new Date()
    start.setUTCHours(0, 0, 0, 0)
    const end = new Date(start)
    end.setUTCDate(end.getUTCDate() + 2)
    end.setUTCHours(23, 59, 59, 999)
    return { startDate: start.toISOString(), endDate: end.toISOString() }
}

test('B01/B11 budget write and read contracts, including empty and history', async () => {
    const { id, a, b } = await fixture()
    const path = '/project/' + id + '/cashbox/' + a.id + '/budget/'
    const empty = await request(path)
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ data: null })

    const period = budgetPeriod()
    const service = container.transferService
    await service.transferWithExternal(id, a.id, { type: 'income', amount: 100 }, user)
    await service.transferWithExternal(id, a.id, { type: 'expense', amount: 300 }, user)
    await service.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 200 }, user)

    const created = await request(path, { ...period, amount: '1200' })
    expect(created.status).toBe(200)
    const budget = await db.cashboxBudget.findFirstOrThrow({ where: { cashboxId: a.id } })
    const current = await request(path)
    const updated = await request(path + budget.id, { amount: '1200' }, undefined, 'PATCH')
    const history = await request(path + 'history')
    const base = { ...period, title: '', description: '', isActive: true, cashboxId: a.id, amount: '1200' }
    expect(history.status).toBe(200)
    expect(await history.json()).toEqual({ data: [base] })
    const bodies = []
    for (const response of [created, current, updated]) {
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body).toMatchObject({ data: { ...base, spent: '300', remaining: '900' } })
        bodies.push(body)
    }
    for (const body of bodies) {
        expect(body).toMatchObject({ data: { usedPercent: '25', remainingDays: 3, dailyRecommendation: '300' } })
    }
    const report = await import('../modules/project/src/modules/transaction/repositories/report')
    const { spyOn } = await import('bun:test')
    const spending = spyOn(report.ReportRepository.prototype, 'spending')
    try {
        const direct = await container.budgetService.getActive(a.id, user, id)
        expect(spending).toHaveBeenCalledTimes(1)
        expect(bodies[1]).toEqual({ data: JSON.parse(JSON.stringify(direct)) })
    } finally {
        spending.mockRestore()
    }
})

test('B02–B05/B09/B10 budget responses reflect new amounts and cancellation dates', async () => {
    const { id, a } = await fixture()
    const path = '/project/' + id + '/cashbox/' + a.id + '/budget/'
    const period = budgetPeriod()
    for (const amount of ['0', '-1']) {
        expect((await request(path, { ...period, amount })).status).toBe(422)
    }
    expect(await db.cashboxBudget.count({ where: { cashboxId: a.id } })).toBe(0)

    const expense = await container.transferService.transferWithExternal(id, a.id, { type: 'expense', amount: 1200 }, user)
    const created = await request(path, { ...period, amount: '1000' })
    expect(await created.json()).toMatchObject({ data: {
        usedPercent: '120', remaining: '-200', dailyRecommendation: '0'
    } })
    const budget = await db.cashboxBudget.findFirstOrThrow({ where: { cashboxId: a.id } })
    const patch = (body: object) => request(path + budget.id, body, undefined, 'PATCH')
    expect((await patch({ amount: '0' })).status).toBe(422)
    expect(await (await request(path)).json()).toMatchObject({ data: { amount: '1000' } })
    await container.transferService.cancelTransaction(expense.id, user, a.id, id)
    expect(await (await request(path)).json()).toMatchObject({ data: { usedPercent: '0', remaining: '1000' } })
    await db.transaction.update({ where: { id: expense.id }, data: { createdAt: new Date(0) } })
    expect(await (await request(path)).json()).toMatchObject({ data: {
        usedPercent: '-120', remaining: '2200', dailyRecommendation: '733.33'
    } })
    const disabled = await patch({ isActive: false })
    expect(await disabled.json()).toMatchObject({ data: {
        usedPercent: '-120', remainingDays: 0, dailyRecommendation: null
    } })
    expect(await (await request(path)).json()).toEqual({ data: null })
    const tomorrow = new Date(Date.now() + 86_400_000)
    const future = await request(path, { ...period, startDate: tomorrow.toISOString(), amount: '500' })
    expect(await future.json()).toMatchObject({ data: {
        usedPercent: '0', remainingDays: 0, dailyRecommendation: null
    } })
})

test('Budget Swagger documents insights on active, create and update', async () => {
    const { swaggerPlugin } = await import('../src/plugins/swagger')
    const docs = new Elysia().use(swaggerPlugin).use(projects)
    const response = await docs.handle(new Request('http://localhost/swagger/json'))
    const doc = await response.json() as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> }
    const root = '/project/{pid}/cashbox/{cid}/budget'
    expect(doc.paths['/project/{pid}/categories'].post).toBeDefined()
    expect(doc.paths['/project/{pid}/cashbox/{cid}/transaction/{tid}/classification'].patch).toBeDefined()
    const budget = doc.paths[root] ?? doc.paths[root + '/']
    for (const operation of [budget.get, budget.post, doc.paths[root + '/{bid}'].patch]) {
        const success = JSON.stringify(operation.responses['200'])
        for (const field of ['usedPercent', 'remainingDays', 'dailyRecommendation']) {
            expect(success).toContain(field)
        }
    }
})

test('B10/B12/B13 budget access follows current membership and account scope', async () => {
    const { id, a } = await fixture()
    const other = await fixture()
    const path = '/project/' + id + '/cashbox/' + a.id + '/budget/'
    const body = { ...budgetPeriod(), amount: '1000' }
    await container.transferService.transferWithExternal(id, a.id, { type: 'expense', amount: 500 }, user)

    async function member(name: 'viewer' | 'editor') {
        const email = crypto.randomUUID() + '@example.test'
        const row = await db.user.create({ data: { email, password: owner.password, name } })
        const role = await db.memberRole.upsert({ where: { name }, create: { name }, update: {} })
        const read = { entity: 'cashbox', setting: 'read' } as const
        const write = [{ entity: 'budget', setting: 'create' }, { entity: 'budget', setting: 'update' }] as const
        for (const right of name === 'viewer' ? [read] : [read, ...write]) {
            const permission = await db.permission.upsert({
                where: { entity_setting: right }, create: right, update: {}
            })
            await db.rolePermissions.createMany({
                data: [{ roleId: role.id, permissionId: permission.id }], skipDuplicates: true
            })
        }
        const membership = await db.projectMember.create({ data: { projectId: id, userId: row.id, roleId: role.id } })
        const login = await request('/auth/login', { email, password })
        const session = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
        return { membership, actor: await container.userService.getById(row.id), session }
    }

    function send(session: string, method: string, data?: object, bid?: number) {
        return api.handle(new Request('http://localhost' + path + (bid ?? ''), {
            method, headers: { cookie: session, 'content-type': 'application/json' },
            body: JSON.stringify(data)
        }))
    }

    const viewer = await member('viewer')
    const editor = await member('editor')
    expect((await send('', 'GET')).status).toBe(401)
    expect((await send(viewer.session, 'POST', body)).status).toBe(403)
    expect((await send(editor.session, 'POST', body)).status).toBe(200)
    const budget = await db.cashboxBudget.findFirstOrThrow({ where: { cashboxId: a.id } })
    const update = { amount: '2000' }
    expect((await send(viewer.session, 'PATCH', update, budget.id)).status).toBe(403)
    expect(await db.cashboxBudget.findUnique({ where: { id: budget.id } })).toEqual(budget)
    const changed = await send(editor.session, 'PATCH', update, budget.id)
    const expected = { data: { usedPercent: '25', remaining: '1500', dailyRecommendation: '500' } }
    expect(await changed.json()).toMatchObject(expected)
    expect(await (await send(viewer.session, 'GET')).json()).toMatchObject(expected)

    await db.projectMember.update({ where: { id: viewer.membership.id }, data: { isDeleted: true } })
    expect((await send(viewer.session, 'GET')).status).toBe(403)
    await expect(container.budgetService.getActive(a.id, viewer.actor, id)).rejects.toThrow('ACCESS_DENIED')

    const foreign = await db.cashboxBudget.create({ data: { ...body, cashboxId: other.a.id } })
    const mixed = await request('/project/' + id + '/cashbox/' + other.a.id + '/budget/')
    expect(mixed.status).toBe(200)
    expect(await mixed.json()).toEqual({ data: null })
    expect((await send(editor.session, 'PATCH', update, foreign.id)).status).toBe(404)
    expect(await db.cashboxBudget.findUnique({ where: { id: foreign.id } })).toEqual(foreign)
})

test('B14 concurrent expense, repeated reads and failed aggregation', async () => {
    const { id, a } = await fixture()
    const path = '/project/' + id + '/cashbox/' + a.id + '/budget/'
    const created = await request(path, { ...budgetPeriod(), amount: '1200' })
    const before = await created.json()
    const [response] = await Promise.all([
        request(path),
        container.transferService.transferWithExternal(id, a.id, { type: 'expense', amount: 300 }, user)
    ])
    const after = await (await request(path)).json()
    expect(after).toMatchObject({ data: {
        spent: '300', remaining: '900', usedPercent: '25', dailyRecommendation: '300'
    } })
    expect([before, after]).toContainEqual(await response.json())
    const counts = () => Promise.all([
        db.cashboxBudget.count(), db.transaction.count(), db.jobRun.count(), db.balanceEvent.count()
    ])
    const baseline = await counts()
    const report = await import('../modules/project/src/modules/transaction/repositories/report')
    const { spyOn } = await import('bun:test')
    const spy = spyOn(report.ReportRepository.prototype, 'spending').mockRejectedValueOnce(new Error('private database details'))
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
        const failed = await request(path)
        expect(failed.status).toBe(500)
        expect(await failed.json()).toEqual({ code: 'INTERNAL_ERROR', description: 'Unexpected error' })
        expect(spy).toHaveBeenCalledTimes(1)
    } finally {
        spy.mockRestore()
        log.mockRestore()
    }
    expect(await (await request(path)).json()).toEqual(after)
    expect(await counts()).toEqual(baseline)
})

async function createdId(path: string, body: object) {
    const response = await request(path, body)
    expect(response.status).toBe(200)
    const result = await response.json() as { data: { id: number } }
    return result.data.id
}

test('C01–C04 C07 project catalogs, tree invariants and paging', async () => {
    const { id, path } = await fixture()
    const categories = '/project/' + id + '/categories'
    const tags = '/project/' + id + '/tags'
    const root = await createdId(categories, { title: 'Home' })
    const child = await createdId(categories, { parentId: root, title: 'Repair' })
    const patch = (id: number, body: object) => request(categories + '/' + id, body, undefined, 'PATCH')
    expect((await patch(child, { title: 'Work' })).status).toBe(200)
    for (const body of [{ title: ' ' }, { title: 'x'.repeat(81) }, { title: 'No', parentId: child }])
        expect((await request(categories, body)).status).toBe(422)
    expect((await request(categories, { title: ' Home ' })).status).toBe(409)
    const foreign = '/project/' + (await fixture()).id + '/categories'
    const other = await createdId(foreign, { title: 'Home' })
    expect((await request(categories, { title: 'Other', parentId: other })).status).toBe(404)
    expect((await patch(root, { archived: true })).status).toBe(409)
    for (const id of [child, root, root]) expect((await patch(id, { archived: true })).status).toBe(200)
    expect(await (await request(categories)).json()).toEqual({ data: [], nextAfterId: null })
    const race = await Promise.all([1, 2].map(() => request(categories, { title: 'Race' })))
    expect(race.map(r => r.status).sort()).toEqual([200, 409])
    const parentId = await createdId(categories, { title: 'Concurrent' })
    const results = await Promise.all([
        patch(parentId, { archived: true }), request(categories, { title: 'Child', parentId })
    ])
    expect(results.map(r => r.status).sort()).toEqual([200, 409])
    const first = await createdId(tags, { title: 'A' })
    expect(await createdId(tags, { title: ' A ' })).toBe(first)
    const second = await createdId(tags, { title: 'B' })
    expect(await (await request(tags + '?limit=1')).json()).toMatchObject({ nextAfterId: first })
    expect(await (await request(tags + '?limit=200&afterId=' + first)).json()).toEqual({
        data: [{ id: second, title: 'B' }], nextAfterId: null
    })
    expect((await request(tags + '?limit=201')).status).toBe(422)
    expect((await request(path + '/tags')).status).toBe(200)
    expect((await api.handle(new Request('http://localhost' + categories))).status).toBe(401)
})

test('C04 catalog permissions and revocation', async () => {
    const { id } = await fixture()
    for (const name of ['viewer', 'editor', 'writer']) {
        const row = await db.user.create({ data: { name, password: owner.password, email: crypto.randomUUID() + '@example.test' } })
        const role = await db.memberRole.upsert({ where: { name }, create: { name }, update: {} })
        const rights = [{ entity: 'transaction', setting: 'read' }, { entity: 'transaction', setting: 'create' },
            { entity: 'project', setting: 'update' }] as const
        for (const right of rights.slice(0, name === 'editor' ? 3 : name === 'writer' ? 2 : 1)) {
            const permission = await db.permission.upsert({ where: { entity_setting: right }, create: right, update: {} })
            await db.rolePermissions.createMany({
                data: [{ roleId: role.id, permissionId: permission.id }], skipDuplicates: true
            })
        }
        const membership = await db.projectMember.create({ data: { projectId: id, userId: row.id, roleId: role.id } })
        const actor = await container.userService.getById(row.id)
        const catalog = container.catalog
        await catalog.categories(id, actor, {})
        const create = catalog.create(id, actor, { title: name })
        if (name === 'editor') await create
        else await expect(create).rejects.toMatchObject({ status: 403 })
        if (name === 'writer') await catalog.tag(id, actor, 'Writer')
        await db.projectMember.update({ where: { id: membership.id }, data: { isDeleted: true } })
        await expect(catalog.categories(id, actor, {})).rejects.toMatchObject({ status: 403 })
    }
})

test('C05–C11 classification, exact replay and concurrent edits', async () => {
    const { id, path, balance, b } = await fixture()
    const base = '/project/' + id
    const categoryId = await createdId(base + '/categories', { title: 'Food' })
    const tags = []
    for (let n = 0; n < 10; n++) tags.push(await createdId(base + '/tags', { title: 'T' + n }))
    const [first, second, third] = tags
    const foreign = '/project/' + (await fixture()).id
    const other = await createdId(foreign + '/tags', { title: 'T0' })
    const key = crypto.randomUUID()
    const body = { amount: '10', type: 'expense', categoryId, tagIds: [first, third, second] }
    const post = (fields: object) => request(path + '/external', { ...body, ...fields }, key)
    for (const fields of [{ tagIds: [...tags, 999] }, { tagIds: [first, first] }, { tagIds: [0] }, { tag: { id: first } }])
        expect((await post(fields)).status).toBe(422)
    expect((await post({ tagIds: [first, other] })).status).toBe(404)
    expect((await request(path + '/transfer', { amount: 1, to: b.id, categoryId })).status).toBe(422)
    expect(await balance()).toBe('0')
    const [one, two] = await Promise.all([post({}), post({ tagIds: [first, second, third] })])
    expect(one.status).toBe(200)
    const result = await one.json() as { data: { id: number } }
    expect(await two.json()).toEqual(result)
    expect((await post({ tagIds: [second, first, third] })).status).toBe(409)
    expect((await post({ categoryId: null })).status).toBe(409)
    const tid = result.data.id
    const patch = (input: object) => request(path + '/' + tid + '/classification', input, undefined, 'PATCH')
    for (const suffix of ['/', '/?paged=true&limit=1']) {
        const history = await (await request(path + suffix)).json()
        expect(history).toMatchObject({ data: [{ tag: { id: first }, classification: {
            version: 0, category: { id: categoryId }, tags: [first, second, third].map(id => ({ id }))
        } }] })
    }
    expect((await patch({ version: 0, tagIds: [other] })).status).toBe(404)
    expect(await (await patch({ version: 0, categoryId: null })).json()).toMatchObject({
        data: { category: null, version: 1, tags: [first, second, third].map(id => ({ id })) }
    })
    const race = await Promise.all([tags, []].map(tagIds => patch({ version: 1, tagIds })))
    expect(race.map(r => r.status).sort()).toEqual([200, 409])
    expect((await patch({ version: 1, tagIds: [] })).status).toBe(409)
    expect((await patch({ version: 2, tagIds: tags })).status).toBe(200)
    expect(await (await patch({ version: 3, tagIds: [], categoryId: null })).json()).toEqual({
        data: { category: null, version: 4, tags: [] }
    })
    expect(await (await post({})).json()).toEqual(result)
    expect(await balance()).toBe('-10')
})

test('C12 concurrent cancellation copies a complete selection', async () => {
    const { id, path, a, balance } = await fixture()
    const catalog = container.catalog
    const category = await catalog.create(id, user, { title: 'Food' })
    const tagIds = await Promise.all(['A','B'].map(async name => (await catalog.tag(id, user, name)).id))
    const service = container.transferService
    const command = { type: 'expense', amount: 10, categoryId: category.id, tagIds } as const
    const [row, other] = await Promise.all([1, 2].map(() => service.transferWithExternal(id, a.id, command, user)))
    expect(row.extraTagSetId).toBe(other.extraTagSetId)
    await catalog.update(id, category.id, user, { archived: true })
    await expect(service.transferWithExternal(id, a.id, command, user)).rejects.toMatchObject({ status: 409 })
    const edit = (tid: number) => request(path + '/' + tid + '/classification', { version: 0, tagIds: [] }, undefined, 'PATCH')
    const [response, [reverse]] = await Promise.all([edit(row.id), service.cancelTransaction(row.id, user, a.id, id)])
    expect([200,409]).toContain(response.status)
    const current = await db.transaction.findUniqueOrThrow({ where: { id: row.id } })
    expect(reverse.categoryId).toBe(category.id)
    expect(reverse.tagId).toBe(current.tagId)
    expect(reverse.extraTagSetId).toBe(current.extraTagSetId)
    for (const tid of [row.id, reverse.id]) expect((await edit(tid)).status).toBe(409)
    expect(await balance()).toBe('-10')
})

test('C13 failed classified debit rolls back its set, balance and replay key', async () => {
    const { id, a, balance } = await fixture()
    const tagIds = await Promise.all(['A','B'].map(async name => (await container.catalog.tag(id, user, name)).id))
    const key = crypto.randomUUID()
    const pay = () => container.transferService.transferWithExternal(id, a.id, { type: 'expense', amount: 1, tagIds }, user, key)
    await db.$executeRaw`ALTER TABLE "transaction" ADD CONSTRAINT test_set CHECK ("extraTagSetId" IS NULL) NOT VALID`
    try {
        await expect(pay()).rejects.toThrow()
        expect(await balance()).toBe('0')
        expect(await db.tagSet.count({ where: { projectId: id } })).toBe(0)
    } finally {
        await db.$executeRaw`ALTER TABLE "transaction" DROP CONSTRAINT test_set`
    }
    await pay()
    expect(await balance()).toBe('-1')
})

test('C05 C07 C08 C12 legacy history, foreign and closed operations', async () => {
    const { id, a, b, path } = await fixture()
    const { transferService: service } = container
    const tag = await db.transactionTag.create({ data: { projectId: id, title: 'Old', legacyId: 2147483647 } })
    const leg = await service.transferWithExternal(id, a.id, { type: 'income', amount: 1, tag: { id: 2147483647 } }, user)
    expect(await (await request(path + '/')).json()).toMatchObject({
        data: [{ classification: { category: null, tags: [{ id: tag.id }], version: 0 } }]
    })
    const [internal] = await service.transferMoneyBetweenCashbox(id, a.id, { amount: 1, to: b.id }, user)
    const edit = (cid: number, tid: number) => service.classify(id, cid, tid, user, { version: 0, tagIds: [] })
    await expect(edit(a.id, internal.id)).rejects.toMatchObject({ status: 409 })
    await expect(edit(b.id, leg.id)).rejects.toMatchObject({ status: 404 })
    const standalone = await db.transaction.create({
        data: { cashboxId: a.id, authorId: owner.id, type: 'expense', amount: '1', tagId: tag.id }
    })
    expect(await edit(a.id, standalone.id)).toEqual({ category: null, tags: [], version: 1 })
    await container.cashboxService.delete(a.id, user, id)
    await expect(edit(a.id, leg.id)).rejects.toMatchObject({ status: 409 })
})

test('C19 project tags default to 50 including unused tags', async () => {
    const { id } = await fixture()
    const path = '/project/' + id + '/tags'
    await db.transactionTag.createMany({
        data: Array.from({ length: 51 }, (_, n) => ({ projectId: id, title: 'Unused ' + n }))
    })
    const tags = await db.transactionTag.findMany({
        where: { projectId: id }, select: { id: true, title: true }, orderBy: { id: 'asc' }
    })
    const cursor = tags[49].id
    expect(await (await request(path)).json()).toEqual({ data: tags.slice(0, 50), nextAfterId: cursor })
    expect(await (await request(path + '?afterId=' + cursor)).json()).toEqual({ data: tags.slice(50), nextAfterId: null })
    expect((await request(path + '?limit=0')).status).toBe(422)
})

test('B04 history and tags reject reversed dates only', async () => {
    const { path } = await fixture()
    const day = '2026-01-02T00:00:00Z'
    for (const suffix of ['/', '/tags']) {
        const url = path + suffix + '?'
        const bad = await request(url + 'start=' + day + '&end=2026-01-01T00:00:00Z')
        expect(bad.status).toBe(422)
        expect(await bad.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
        for (const query of ['start=' + day, 'end=' + day, 'start=' + day + '&end=' + day]) {
            expect((await request(url + query)).status).toBe(200)
        }
    }
})

test('B05 complete list metadata counts only matching accounts', async () => {
    const { BaseService } = await import('../src/repositories/BaseService')
    const { id } = await fixture()
    await fixture()
    await db.cashbox.create({ data: { title: 'Third', projectId: id } })
    const boxes = new BaseService('cashbox', db)
    const fieldFilter = { projectId: id }
    for (const partial of [{ page: 2 }, { limit: 1 }, {}]) {
        const result = await boxes.getWithPagination({ fieldFilter, ...partial })
        expect(result).toMatchObject({ totalItems: 3, totalPages: 1, currentPage: 1, hasNextPage: false })
        expect(result.items).toHaveLength(3)
    }
    const last = await boxes.getWithPagination({ fieldFilter, page: 2, limit: 2 })
    expect(last).toMatchObject({ totalItems: 3, totalPages: 2, hasNextPage: false })
    expect(last.items).toHaveLength(1)
    expect(await boxes.getWithPagination({ fieldFilter: { id: -1 } }))
        .toMatchObject({ totalItems: 0, totalPages: 0, items: [] })
})
