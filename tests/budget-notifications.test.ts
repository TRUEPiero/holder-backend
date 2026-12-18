import { test, expect, afterAll, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import { assertTestTargets } from './guard'
import { crossed, validate } from '../modules/project/src/modules/budget-notifications/entity'
import { BudgetNotificationRepository } from '../modules/project/src/modules/budget-notifications/repository'
import { ReportRepository } from '../modules/project/src/modules/transaction/repositories/report'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { container } = await import('../modules/containers')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { swaggerPlugin } = await import('../src/plugins/swagger')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(users).use(projects)
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(async () => {
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})

const service = container.budgetNotifications
const payments = container.transferService
const password = 'alerts-test'
const hash = await Bun.password.hash(password)
async function user() {
    const row = await db.user.create({ data: {
        name: 'Owner', email: crypto.randomUUID() + '@example.test', password: hash
    } })
    await db.user.update({ where: { id: row.id }, data: { telegramId: String(72000000 + row.id) } })
    return container.userService.getById(row.id)
}

async function fixture() {
    const owner = await user()
    const { id: projectId } = await db.project.create({ data: { title: 'Family', ownerId: owner.getId() } })
    const box = (title: string) => db.cashbox.create({ data: { projectId, title } })
    const a = await box('Card')
    const b = await box('Cash')
    const dates = { startDate: new Date('2020-01-01'), endDate: new Date('2099-12-31') }
    const account = await db.cashboxBudget.create({ data: { ...dates, amount: 100, cashboxId: a.id, title: 'Monthly' } })
    const food = await container.catalog.create(projectId, owner, { title: 'Food' })
    const cafe = await container.catalog.create(projectId, owner, { title: 'Cafe', parentId: food.id })
    const category = await container.categoryBudgets.create(projectId, owner, {
        categoryId: food.id, amount: '100', startDate: dates.startDate.toISOString(), endDate: dates.endDate.toISOString()
    })
    const cashbox = { kind: 'cashbox' as const, budgetId: account.id, projectId }
    const group = { kind: 'category' as const, budgetId: category.id, projectId }
    const spend = (amount: string, key = crypto.randomUUID(), cashboxId = a.id, categoryId = cafe.id) =>
        payments.transferWithExternal(projectId, cashboxId, { type: 'expense', amount, categoryId }, owner, key)
    const events = () => db.budgetDelivery.findMany({ where: { subscription: { projectId } }, orderBy: { id: 'asc' } })
    return { owner, projectId, a, b, cafe, group, cashbox, spend, events }
}

test('I10 exact comparisons and invalid sets', () => {
    expect(crossed('100000','79999.99',[80],[])).toEqual([])
    expect(crossed('100000','80000',[80],[])).toEqual([80])
    expect(crossed('100','105',[50,80,100],[50])).toEqual([80,100])
    for (const levels of [[],[80,80],[80,50],[0],[101],[1.5]]) expect(() => validate(levels)).toThrow()
})

test('I10 one event per budget for 40 → 105 → 70 → 85 and replay', async () => {
    const f = await fixture()
    const repo = spyOn(BudgetNotificationRepository.prototype, 'subscribers')
    const totals = spyOn(ReportRepository.prototype, 'spending')
    try {
        await f.spend('5')
        const part = await f.spend('35')
        expect(totals).not.toHaveBeenCalled()
        for (const target of [f.cashbox,f.group]) await service.set(target, f.owner, 0, [50,80,100])
        const key = crypto.randomUUID()
        await f.spend('65', key)
        await f.spend('65', key)
        await payments.cancelTransaction(part.id, f.owner, f.a.id, f.projectId)
        await f.spend('15')
        expect(await f.events()).toMatchObject([
            { levels: [50,80,100], spent: '105' }, { levels: [50,80,100], spent: '105' }
        ])
        expect(repo).toHaveBeenCalledTimes(10)
        const messages: string[] = []
        for (const row of await f.events()) {
            const send = async (_recipient: string, text: string) => { messages.push(text) }
            await worker.deliver(row.id, send)
            await worker.deliver(row.id, send)
        }
        expect(messages).toHaveLength(2)
        for (const text of messages) {
            expect(text).toContain('105%')
            expect(text).toContain('-5')
            expect(text).toContain('Family')
        }
        const box = await db.cashbox.findUniqueOrThrow({ where: { id: f.a.id } })
        expect(box.balance.toFixed()).toBe('-85')
    } finally { totals.mockRestore(); repo.mockRestore() }
})

test('I10 grouped levels, foreign keys, rollback and unique marks', async () => {
    const f = await fixture()
    await f.spend('40')
    for (const target of [f.cashbox, f.group]) await service.set(target, f.owner, 0, [50,80,100])
    const key = crypto.randomUUID()
    const failure = spyOn(BudgetNotificationRepository.prototype, 'enqueue').mockImplementationOnce(() => {
        throw Error('queue failure')
    })
    try { await expect(f.spend('65',key)).rejects.toThrow('queue failure') }
    finally { failure.mockRestore() }
    expect(await f.events()).toHaveLength(0)
    expect(await db.transaction.count({ where: { cashboxId: f.a.id } })).toBe(1)
    await f.spend('65',key)
    const events = await f.events()
    expect(events).toHaveLength(2)
    for (const event of events) expect(event).toMatchObject({ levels: [50,80,100], spent: '105' })
    await expect(Promise.resolve(db.budgetThreshold.create({ data: {
        subscriptionId: events[0].subscriptionId, threshold: 50
    } }))).rejects.toMatchObject({ code: 'P2002' })
    await expect(Promise.resolve(db.budgetSubscription.create({ data: {
        projectId: f.projectId, userId: (await user()).getId(), recipient: 'test',
        cashboxBudgetId: f.cashbox.budgetId, categoryBudgetId: f.group.budgetId, thresholds: [50]
    } }))).rejects.toThrow()
})

test('I10 two cashboxes, same parent, one concurrent crossing', async () => {
    const f = await fixture()
    await service.set(f.group, f.owner, 0, [80])
    await Promise.all([f.spend('45'), f.spend('45', crypto.randomUUID(), f.b.id)])
    expect(await f.events()).toMatchObject([{ spent: '90', levels: [80] }])
})

type Fixture = Awaited<ReturnType<typeof fixture>>
const worker = container.budgetDelivery
async function client(f: Fixture) {
    const res = await api.handle(new Request('http://localhost/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: f.owner.getEmail(), password })
    }))
    expect(res.status).toBe(200)
    const cookie = res.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    return (method: string, path: string, body?: unknown) => api.handle(new Request(
        'http://localhost/project/' + f.projectId + '/budget-notifications/' + path,
        { method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }
    ))
}

test('I10 HTTP contract, scope, stale edits, baseline and disabled history', async () => {
    const f = await fixture()
    const request = await client(f)
    const path = 'cashbox/' + f.cashbox.budgetId
    const docs = await api.handle(new Request('http://localhost/swagger/json'))
    expect(await docs.text()).toContain('/budget-notifications/')
    const url = 'http://localhost/project/' + f.projectId + '/budget-notifications/' + path
    expect((await api.handle(new Request(url))).status).toBe(401)
    expect(await (await request('GET', path)).json()).toEqual({ data: { enabled: false, version: 0, thresholds: [50,80,100] } })
    expect(await (await request('GET','cashbox')).json()).toMatchObject({ data: [{ id: f.cashbox.budgetId }] })
    const other = await fixture()
    expect((await request('GET', 'cashbox/' + other.cashbox.budgetId)).status).toBe(404)
    await expect(service.get(f.group, other.owner)).rejects.toMatchObject({ status: 403 })
    for (const extra of [{ userId: 1 }, { chatId: 1 }, { thresholds: [] }, { thresholds: [80,80] }])
        expect((await request('PUT', path, { version: 0, ...extra })).status).toBe(422)
    await f.spend('65')
    for (let i = 0; i < 2; i++)
        expect(await (await request('PUT', path, { version: 0 })).json()).toEqual({
            data: { enabled: true, version: 1, thresholds: [50,80,100] }
        })
    const edits = await Promise.all([70,75].map(t => request('PUT', path, { version: 1, thresholds: [50,t] })))
    expect(edits.map(r => r.status).sort()).toEqual([200,409])
    await f.spend('1')
    expect(await f.events()).toHaveLength(0)
    expect((await request('DELETE', path + '?version=2')).status).toBe(200)
    await db.user.update({ where: { id: f.owner.getId() }, data: { telegramId: null } })
    expect((await request('PUT', path, { version: 3 })).status).toBe(409)
})

test('I10 two subscribers share one aggregate, revoked reader cannot receive', async () => {
    const f = await fixture()
    const member = await user()
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const link = await db.projectMember.create({ data: { projectId: f.projectId, userId: member.getId(), roleId: role.id } })
    for (const entity of ['project','cashbox','transaction'] as const) {
        const key = { entity, setting: 'read' } as const
        const permission = await db.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        await db.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
    }
    await service.set(f.cashbox, member, 0, [40])
    await service.set(f.cashbox, f.owner, 0, [50])
    const totals = spyOn(ReportRepository.prototype, 'spending')
    const batch = spyOn(BudgetNotificationRepository.prototype, 'enqueue')
    try {
        await f.spend('60')
        expect(totals).toHaveBeenCalledTimes(1)
        expect(batch).toHaveBeenCalledTimes(1)
    } finally { totals.mockRestore(); batch.mockRestore() }
    await db.projectMember.update({ where: { id: link.id }, data: { isDeleted: true } })
    const sent: string[] = []
    for (const row of await f.events()) await worker.deliver(row.id, async id => { sent.push(id) })
    expect(sent).toEqual([f.owner.getTelegramId()])
    await service.stop(member)
})

test('I10 lower limits and move between parents, ignore archived and finished', async () => {
    const f = await fixture()
    const { owner, projectId, group, cashbox } = f
    for (const target of [group, cashbox]) await service.set(target, owner, 0, [80])
    const payment = await f.spend('40')
    await container.budgetService.update(cashbox.budgetId, owner, { amount: '50' }, f.a.id, projectId)
    await container.categoryBudgets.update(projectId, owner, group.budgetId, { version: 1, amount: '50' })
    expect(await f.events()).toHaveLength(2)
    const parent = await container.catalog.create(projectId, owner, { title: 'Other' })
    const child = await container.catalog.create(projectId, owner, { title: 'New', parentId: parent.id })
    const other = await container.categoryBudgets.create(projectId, owner, {
        categoryId: parent.id, amount: '40', startDate: '2020-01-01T00:00:00Z', endDate: '2099-12-31T00:00:00Z'
    })
    const target = { ...group, budgetId: other.id }
    const subcategory = await container.categoryBudgets.create(projectId, owner, {
        categoryId: child.id, amount: '40', startDate: '2020-01-01T00:00:00Z', endDate: '2099-12-31T00:00:00Z'
    })
    const nested = { ...target, budgetId: subcategory.id }
    await service.set(nested, owner, 0, [100])
    await service.set(target, owner, 0, [100])
    const checks = spyOn(service, 'check')
    try {
        await payments.classify(projectId, f.a.id, payment.id, owner, { version: 0, categoryId: child.id })
        expect(checks.mock.calls.map(call => call[1])).toEqual([group, target, nested])
    } finally { checks.mockRestore() }
    expect(await f.events()).toHaveLength(4)
    await container.categoryBudgets.update(projectId, owner, group.budgetId, { version: 2, finish: true })
    await container.catalog.update(projectId, child.id, owner, { archived: true })
    await container.catalog.update(projectId, parent.id, owner, { archived: true })
    for (const item of [group, target])
        await expect(service.set(item, owner, 1, [60])).rejects.toMatchObject({ status: 409 })
})

async function queued() {
    const f = await fixture()
    await service.set(f.cashbox, f.owner, 0, [50])
    await f.spend('65')
    const [row] = await f.events()
    const read = () => db.budgetDelivery.findUniqueOrThrow({ where: { id: row.id } })
    return { ...f, row, read }
}

test('I10 two processes, expired leases and late acknowledgement', async () => {
    const { BudgetDeliveryRepository } = await import('../modules/project/src/modules/budget-notifications/repositories/delivery')
    const repo = new BudgetDeliveryRepository(db)
    const { row, read } = await queued()
    const run = async () => {
        const child = Bun.spawn(['bun', 'tests/budget-alert-process.ts', String(row.id)], { stdout: 'pipe' })
        const text = await new Response(child.stdout).text()
        expect(await child.exited).toBe(0)
        return text
    }
    const results = await Promise.all([run(), run()])
    expect(results.join('').match(/mock-send/g)).toHaveLength(1)
    expect(await read()).toMatchObject({ state: 'sent', attempts: 1, claim: null, spent: null, amount: null, levels: [] })
    for (const state of ['preparing','sending'] as const) {
        const f = await queued()
        const { id, version, subscriptionId } = f.row
        await db.budgetDelivery.update({ where: { id }, data: { state, attempts: 1, leaseUntil: new Date(0), claim: 'old' } })
        await repo.recover(new Date())
        let sends = 0
        await worker.deliver(id, async () => { sends++ })
        expect(sends).toBe(state === 'sending' ? 0 : 1)
        const stale = await db.$transaction(tx => repo.finish(tx, { id, state, claim: 'old' }, 'failed', null, subscriptionId, version))
        expect(stale.count).toBe(0)
        expect((await f.read()).state).toBe(state === 'sending' ? 'unknown' : 'sent')
    }
}, 30000)

test('I10 blocked, uncertain outcome, retries capped and backoff', async () => {
    const { GrammyError } = await import('grammy')
    for (const code of [403, 429, 500, 0]) {
        const f = await queued()
        let sends = 0
        const send = async () => {
            sends++
            if (!code) throw Error('timeout')
            throw new GrammyError('test', { ok: false, error_code: code, description: 'test',
                parameters: { retry_after: 70 } }, 'sendMessage', {})
        }
        let now = new Date()
        const attempt = () => worker.deliver(f.row.id, send, () => now)
        await attempt()
        await attempt()
        expect(sends).toBe(1)
        if (code === 429) {
            for (const seconds of [70,70,120,240]) {
                now = new Date(+now + seconds * 1000)
                expect((await f.read()).nextAt).toEqual(now)
                await attempt()
            }
            expect(await f.read()).toMatchObject({ state: 'failed', attempts: 5 })
        } else if (code === 403) {
            expect((await service.get(f.cashbox, f.owner)).enabled).toBe(false)
            expect((await f.read()).state).toBe('skipped')
        } else expect((await f.read()).state).toBe('unknown')
    }
})

test('I10 binding, version, expiration and opt-out checked before send', async () => {
    for (const reason of ['binding','version','expired','off']) {
        const f = await queued()
        if (reason === 'binding') await db.user.update({ where: { id: f.owner.getId() }, data: { telegramId: null } })
        if (reason === 'version') await service.set(f.cashbox, f.owner, 1, [80])
        if (reason === 'off') await service.stop(f.owner)
        const clock = () => reason === 'expired' ? new Date('2100-01-01') : new Date()
        await worker.deliver(f.row.id, async () => { throw Error('unexpected send') }, clock)
        expect((await f.read()).state).toBe('skipped')
    }
})

test('I10 Telegram two locales, cancel, stale button, Redis outage, HTTP parity and opt-out', async () => {
    const { createBot } = await import('../modules/bot/core/bot')
    const { dialogStore } = await import('../modules/bot/core/dialogs')
    const { DialogStore } = await import('../modules/bot/core/dialog-store')
    const f = await fixture()
    const request = await client(f)
    const sender = Number(f.owner.getTelegramId())
    const from = { id: sender, is_bot: false, first_name: 'Test' }
    const chat = { id: sender, type: 'private' as const, first_name: 'Test' }
    let screen = ''
    const mock = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
        if (req.url.endsWith('/editMessageText')) screen = await req.text()
        return Response.json({ ok: true, result: true })
    } })
    try {
        const bot = createBot('123:test', { apiRoot: mock.url.origin })
        bot.botInfo = {
            id: 123, is_bot: true, first_name: 'Holder', username: 'test_bot',
            can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
            can_connect_to_business: false, has_main_web_app: false
        }
        let seq = 0
        const click = (data: string) => bot.handleUpdate({ update_id: ++seq, callback_query: {
            id: String(seq), data, chat_instance: 'private', from,
            message: { date: 1, chat, message_id: 1, text: 'screen' }
        } })
        const message = (text: string) => bot.handleUpdate({ update_id: ++seq, message: {
            date: 1, chat, from, message_id: seq, text,
            entities: text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length: text.length }] : []
        } })
        const button = (action: string) => {
            const match = screen.match(new RegExp('ba:[a-f0-9-]+:' + action + '"'))
            if (!match) throw Error('Missing button ' + action)
            return match[0].slice(0,-1)
        }
        const key = 'dialog:' + sender + ':' + sender
        for (const target of [f.cashbox, f.group]) {
            const ru = target.kind === 'cashbox'
            await dialogStore().write(key, {
                user_id: f.owner.getId(), project_id: f.projectId, cashbox_id: 0, transaction_id: 0, member_id: 0,
                history: [], entityData: {}, ...{ __language_code: ru ? 'ru' : 'en' }
            })
            await click('ba:open:' + f.projectId)
            expect(screen).toContain(ru ? 'Уведомления бюджета' : 'Budget alerts')
            await click(button(target.kind))
            await click(button(String(target.budgetId)))
            const stale = button('enable')
            await click(button('edit'))
            await click(button('cancel'))
            await click(stale)
            expect((await service.get(target, f.owner)).enabled).toBe(false)
            await click(button('edit'))
            await message('50, 80, 100')
            const save = button('save')
            const outage = spyOn(DialogStore.prototype, 'read').mockRejectedValueOnce(Error('Redis offline'))
            try { await expect(click(save)).rejects.toThrow('Redis offline') } finally { outage.mockRestore() }
            expect((await service.get(target, f.owner)).enabled).toBe(false)
            await click(save)
            const response = await request('GET', target.kind + '/' + target.budgetId)
            expect(await response.json()).toEqual({ data: { enabled: true, thresholds: [50,80,100], version: 1 } })
            await click(button('edit'))
            await message('60, 90')
            await click(button('save'))
            const path = target.kind + '/' + target.budgetId
            expect(await (await request('GET', path)).json()).toEqual({
                data: { enabled: true, thresholds: [60,90], version: 2 }
            })
            expect((await request('PUT', path, { version: 2 })).status).toBe(200)
            await click(button('list'))
            await click(button(String(target.budgetId)))
            expect(screen).toContain('50%, 80%, 100%')
        }
        await f.spend('5')
        const part = await f.spend('35')
        await f.spend('65')
        await payments.cancelTransaction(part.id, f.owner, f.a.id, f.projectId)
        await f.spend('15')
        expect(await f.events()).toMatchObject([{ spent: '105' }, { spent: '105' }])
        await dialogStore().delete(key)
        await message('/budget_alerts_off')
        for (const target of [f.cashbox, f.group]) expect((await service.get(target, f.owner)).enabled).toBe(false)
    } finally { mock.stop(true) }
}, 15000)

test('I10 resubscription at 85 percent retains prior marks without backfill', async () => {
    const f = await fixture()
    await f.spend('85')
    for (const target of [f.group, f.cashbox]) {
        await service.set(target, f.owner, 0, [50,80,100])
        await service.set(target, f.owner, 1, null)
        await service.set(target, f.owner, 2, [50,80,100])
    }
    expect(await f.events()).toHaveLength(0)
    await f.spend('15')
    expect(await f.events()).toMatchObject([{ levels: [100] }, { levels: [100] }])
})
