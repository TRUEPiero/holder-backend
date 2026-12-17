import { test, expect, afterAll } from 'bun:test'
import { assertTestTargets } from './guard'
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
