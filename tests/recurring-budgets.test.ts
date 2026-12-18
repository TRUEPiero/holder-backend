import { test, expect, afterAll, spyOn } from 'bun:test'
import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { container } = await import('../modules/containers')
const password = 'recurring-test'
const hash = await Bun.password.hash(password)
async function user() {
    const row = await db.user.create({ data: {
        name: 'Owner', email: crypto.randomUUID() + '@example.test', password: hash
    } })
    await db.user.update({ where: { id: row.id }, data: { telegramId: String(73000000 + row.id) } })
    return container.userService.getById(row.id)
}
afterAll(async () => { await db.$disconnect() })

async function fixture() {
    const owner = await user()
    const { id: projectId } = await db.project.create({ data: { title: 'Family', ownerId: owner.getId() } })
    const { id: cashboxId } = await db.cashbox.create({ data: { projectId, title: 'Card' } })
    const startDate = new Date('2020-01-01')
    const endDate = new Date('2099-12-31T23:59:59.999Z')
    const input = { startDate, endDate, amount: '10000', title: 'Monthly' }
    await container.budgetService.create(owner, input, cashboxId, projectId)
    const account = await db.cashboxBudget.findFirstOrThrow({ where: { cashboxId } })
    const food = await container.catalog.create(projectId, owner, { title: 'Food' })
    const category = await container.categoryBudgets.create(projectId, owner, {
        categoryId: food.id, amount: '10000', startDate: startDate.toISOString(), endDate: endDate.toISOString()
    })
    return { projectId, owner, cashboxId, account, category, food, input }
}

test('I11 project FK, unique period, date edits and early finish', async () => {
    const f = await fixture()
    const { projectId, owner, cashboxId, account } = f
    const nextStart = new Date('2100-01-01')
    const data = {
        projectId, cashboxId, sourceCashboxId: account.id, key: 'one', fingerprint: 'one',
        creatorId: owner.getId(), executorId: owner.getId(), baseAmount: '10000', carryEnabled: false,
        anchor: account.startDate, nextStart, firstStart: nextStart, frequency: 'month', mode: 'calendar'
    } as const
    const other = await fixture()
    await expect(Promise.resolve(db.budgetSchedule.create({ data: { ...data, projectId: other.projectId } }))).rejects.toThrow()
    const schedule = await db.budgetSchedule.create({ data })
    const run = { scheduleId: schedule.id, version: 1, periodStart: nextStart, periodEnd: new Date('2100-01-31'),
        reason: 'OVERLAP', calculatedAt: nextStart, snapshot: {} }
    await db.budgetRun.create({ data: run })
    await expect(Promise.resolve(db.budgetRun.create({ data: run }))).rejects.toThrow()
    const update = (patch: { endDate?: Date, isActive?: boolean }) =>
        container.budgetService.update(account.id, owner, patch, cashboxId, projectId)
    await expect(update({ endDate: nextStart })).rejects.toMatchObject({ status: 409 })
    await update({ endDate: new Date('2099-12-30') })
    await update({ isActive: false })
    expect((await db.cashboxBudget.findUniqueOrThrow({ where: { id: account.id } })).finishedAt).toBeInstanceOf(Date)
    expect((await db.budgetSchedule.findUniqueOrThrow({ where: { id: schedule.id } })).nextStart).toEqual(nextStart)
    const create = () => container.budgetService.create(owner, {
        ...f.input, startDate: nextStart, endDate: new Date('2100-01-31')
    }, cashboxId, projectId)
    const results = await Promise.allSettled([create(), create()])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
})

const service = container.recurring
const runner = container.recurringRunner
type Fixture = Awaited<ReturnType<typeof fixture>>
function input(f: Fixture, kind: 'cashbox' | 'category' = 'cashbox') {
    return { kind, sourceBudgetId: kind === 'cashbox' ? f.account.id : f.category.id,
        frequency: 'month', mode: 'calendar', carryEnabled: true, carryCap: '2000' } as const
}
const start = new Date('2100-01-01')
const later = new Date('2100-02-01')
const load = (id: number) => db.budgetSchedule.findUniqueOrThrow({ where: { id } })
const runs = (id: number) => db.budgetRun.findMany({ where: { scheduleId: id }, orderBy: { id: 'asc' } })

async function reader(f: Fixture, editor = false) {
    const member = await user()
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const link = await db.projectMember.create({ data: { projectId: f.projectId, userId: member.getId(), roleId: role.id } })
    const keys: import('@prisma/client').Prisma.PermissionEntitySettingCompoundUniqueInput[] = [
        { entity: 'project', setting: 'read' }, { entity: 'cashbox', setting: 'read' },
        { entity: 'transaction', setting: 'read' }
    ]
    if (editor) keys.push({ entity: 'budget', setting: 'create' }, { entity: 'budget', setting: 'update' })
    for (const key of keys) {
        const permission = await db.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        await db.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
    }
    const revoke = () => db.projectMember.update({ where: { id: link.id }, data: { isDeleted: true } })
    return { member, revoke }
}

test('I11 preview, editor replay, version race, revoked permissions and resume', async () => {
    const f = await fixture()
    const { projectId: pid, owner } = f
    const { member, revoke } = await reader(f, true)
    const draft = input(f)
    expect(await service.preview(pid, member, draft)).toMatchObject({ nextStart: start, amount: '12000' })
    expect((await service.list(pid, owner)).data).toHaveLength(0)
    const create = () => service.create(pid, member, draft, 'test')
    const [a,b] = await Promise.all([create(),create()])
    expect(a.id).toBe(b.id)
    await expect(service.create(pid, member, input(f,'category'), 'test')).rejects.toMatchObject({ status: 409 })
    const edits = await Promise.allSettled(['1','2'].map(baseAmount => service.update(pid, owner, a.id, { version: 1, baseAmount })))
    expect(edits.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    await revoke()
    expect(await runner.run(await load(a.id), start)).toBe('paused')
    const row = await load(a.id)
    expect(row.reason).toBe('ACCESS')
    const resumed = await service.update(pid, owner, a.id, { version: row.version, enabled: true })
    expect(resumed.enabled).toBe(true)
    expect((await load(a.id)).resetCarry).toBe(true)
})

test('I11 I12 both targets, atomic history, cancellation, reclassification and frozen carry', async () => {
    const f = await fixture()
    const { projectId: pid, owner, cashboxId, food } = f
    const spend = (amount: string) => container.transferService.transferWithExternal(pid, cashboxId,
        { amount, type: 'expense', categoryId: food.id }, owner)
    const payment = await spend('7000')
    const extra = await spend('2500')
    await container.transferService.cancelTransaction(extra.id, owner, cashboxId, pid)
    const { RecurringRepository } = await import('../modules/project/src/modules/recurring-budgets/repository')
    for (const kind of ['cashbox','category'] as const) {
        const row = await service.create(pid, owner, input(f, kind), kind)
        const failure = spyOn(RecurringRepository.prototype,'record').mockImplementationOnce(() => { throw Error('history') })
        try { await expect(runner.run({ ...row, projectId: pid }, start)).rejects.toThrow('history') }
        finally { failure.mockRestore() }
        expect(await runs(row.id)).toHaveLength(0)
        const due = await load(row.id)
        await Promise.all([runner.run(due,start), runner.run(due,start)])
        expect(await runs(row.id)).toMatchObject([{ snapshot: { amount: '12000', spent: '7000', carry: '2000' } }])
        expect((await load(row.id)).nextStart).toEqual(later)
    }
    await container.transferService.classify(pid, cashboxId, payment.id, owner, { version: 0, categoryId: null })
    expect((await container.categoryBudgets.get(pid, owner, f.category.id)).spent).toBe('0')
    for (const row of (await service.list(pid,owner)).data)
        expect(await runs(row.id)).toMatchObject([{ snapshot: { amount: '12000', spent: '7000' } }])
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: cashboxId } })).balance.toFixed()).toBe('-7000')
    expect(await db.transaction.count({ where: { cashboxId } })).toBe(3)
})

test('I11 independent processes, restart and manual overlap reset carry', async () => {
    const f = await fixture()
    const { projectId: pid, owner, cashboxId } = f
    const row = await service.create(pid, owner, input(f), 'one')
    const create = () => container.budgetService.create(owner, {
        startDate: start, endDate: new Date(+later-1), amount: '500'
    }, cashboxId, pid)
    await create()
    const work = () => Bun.spawn(['bun','tests/recurring-process.ts',String(row.id),start.toISOString()]).exited
    expect(await Promise.all([work(),work()])).toEqual([0,0])
    expect(await runs(row.id)).toMatchObject([{ reason: 'OVERLAP' }])
    expect(await db.budgetConflict.count({ where: { run: { scheduleId: row.id } } })).toBe(1)
    for (let i=0; i<2; i++) await runner.run(await load(row.id), new Date('2100-03-01'))
    expect(await runs(row.id)).toMatchObject([{ reason: 'OVERLAP' }, { snapshot: { amount: '10000' } }, { snapshot: { amount: '12000' } }])
},30000)

test('I11 manual race and early completion exclude later expenses', async () => {
    const f = await fixture()
    const { projectId: pid, owner, cashboxId } = f
    const row = await service.create(pid, owner, input(f), 'one')
    await container.budgetService.update(f.account.id, owner, { isActive: false }, cashboxId, pid)
    await container.transferService.transferWithExternal(pid, cashboxId, { type: 'expense', amount: '9000' }, owner)
    const due = await load(row.id)
    const race = await Promise.allSettled([runner.run(due,start), container.budgetService.create(owner, {
        amount: '1', startDate: start, endDate: new Date(+later-1)
    }, cashboxId, pid)])
    expect(race[0].status).toBe('fulfilled')
    expect(await db.cashboxBudget.count({ where: { cashboxId, startDate: start } })).toBe(1)
    expect(await runs(row.id)).toMatchObject([{ snapshot: { spent: '0' } }])
})

test('I11 notices respect binding, retry_after and uncertain results', async () => {
    const { GrammyError } = await import('grammy')
    for (const reason of ['unlinked','timeout','retry','blocked'] as const) {
        const f = await fixture()
        const row = await service.create(f.projectId, f.owner, input(f), 'one')
        await container.budgetService.create(f.owner, { startDate: start, endDate: later, amount: '10' }, f.cashboxId, f.projectId)
        await runner.run(await load(row.id), start)
        const [{ id: runId }] = await runs(row.id)
        if (reason === 'unlinked') await db.user.update({ where: { id: f.owner.getId() }, data: { telegramId: null } })
        let calls = 0
        const send = async () => {
            calls++
            if (reason === 'timeout') throw Error('timeout')
            if (calls === 1) throw new GrammyError('test', { ok: false, error_code: reason === 'blocked' ? 403 : 429,
                description: 'test', parameters: { retry_after: 70 } }, 'sendMessage', {})
        }
        for (const seconds of [0,69,70]) {
            await container.conflictNotices.deliver(runId, send, new Date(+start + seconds * 1000))
            if (seconds === 69 && reason === 'retry') expect(calls).toBe(1)
        }
        const notice = await db.budgetConflict.findUniqueOrThrow({ where: { runId } })
        expect(notice.state).toBe(({ unlinked:'skipped', retry:'sent', timeout:'unknown', blocked:'failed' } as const)[reason])
        expect(calls).toBe(reason === 'unlinked' ? 0 : reason === 'retry' ? 2 : 1)
        expect(await runs(row.id)).toHaveLength(1)
    }
})

test('I11 retry budget, stale jobs and stop', async () => {
    const f = await fixture()
    const row = await service.create(f.projectId, f.owner, input(f), 'retry')
    const failure = spyOn(runner, 'run').mockRejectedValue(Error('outage'))
    try {
        for (let i=0; i<5; i++) await runner.process(await load(row.id), new Date(+start + i*3600000))
    } finally { failure.mockRestore() }
    const paused = await load(row.id)
    expect(paused).toMatchObject({ enabled: false, reason: 'RETRY_LIMIT', failures: 5 })
    expect(await runner.run(paused,later)).toBe('stale')
    expect(await runs(row.id)).toHaveLength(0)
})

const { Elysia } = await import('elysia')
const { getRedis } = await import('../src/common/redis')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { swaggerPlugin } = await import('../src/plugins/swagger')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(users).use(projects)
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(() => { if (redis.isOpen) redis.destroy() })

async function client(f: Fixture, actor = f.owner) {
    const res = await api.handle(new Request('http://localhost/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: actor.getEmail(), password })
    }))
    expect(res.status).toBe(200)
    const cookie = res.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    return (method: string, path = '', body?: unknown, key = 'create') => api.handle(new Request(
        'http://localhost/project/' + f.projectId + '/recurring-budgets/' + path,
        { method, headers: { cookie, 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }
    ))
}

test('I11 HTTP, project boundaries, pagination, decimal strings, validation, Swagger', async () => {
    const f = await fixture()
    const other = await fixture()
    const { member } = await reader(f)
    const request = await client(f)
    const viewer = await client(f, member)
    const draft = input(f)
    const base = 'http://localhost/project/' + f.projectId + '/recurring-budgets/'
    expect((await api.handle(new Request(base))).status).toBe(401)
    const docs = await api.handle(new Request('http://localhost/swagger/json'))
    expect(await docs.text()).toContain('/recurring-budgets/')
    expect((await viewer('POST','',draft)).status).toBe(403)
    expect((await request('POST','',input(other))).status).toBe(404)
    expect((await request('POST','',{ ...draft, userId: 5 })).status).toBe(422)
    expect((await request('GET','?limit=51')).status).toBe(422)
    expect(await (await request('GET','sources?kind=cashbox')).json()).toMatchObject({ data: [{ id: draft.sourceBudgetId }] })
    expect(await (await request('POST','preview',draft)).json()).toMatchObject({ data: { amount: '12000' } })
    expect(await (await request('GET')).json()).toMatchObject({ data: [] })
    const created = await request('POST','',draft)
    expect(created.status).toBe(201)
    const row = (await service.list(f.projectId,f.owner)).data[0]
    const path = String(row.id)
    expect((await request('POST','',input(f,'category'))).status).toBe(409)
    expect((await request('POST','',input(f,'category'),'two')).status).toBe(201)
    expect(await (await viewer('GET','?limit=1')).json()).toMatchObject({ nextAfterId: row.id })
    expect(await (await request('GET','?afterId=' + row.id)).json()).toMatchObject({ data: [{ kind: 'category' }] })
    expect((await request('PATCH',path,{ version: 1, title: ' ' })).status).toBe(422)
    expect((await request('PATCH',path,{ version: 1 })).status).toBe(422)
    const baseAmount = '0.100000000000000000000000000001'
    const patch = await request('PATCH',path,{ version: 1, baseAmount, carryEnabled: false })
    expect(await patch.json()).toMatchObject({ data: { version: 2, baseAmount, carryCap: null } })
    expect((await request('PATCH',path,{ version: 1, enabled: false })).status).toBe(409)
    await runner.run(await load(row.id), start)
    expect(await (await request('GET',path + '/runs')).json()).toMatchObject({ data: [{ snapshot: { amount: baseAmount } }] })
    expect((await request('PUT',path + '/my-notifications',{ version: 0, enabled: true, userId: member.getId() })).status).toBe(422)
})

test('I11 I10 only consenting, authorized and bound users inherit fresh thresholds after pause', async () => {
    const f = await fixture()
    const { projectId: pid, owner } = f
    const { member, revoke } = await reader(f)
    const other = await reader(f)
    const draft = input(f)
    const row = await service.create(pid, owner, draft, 'one')
    const target = { projectId: pid, kind: draft.kind, budgetId: draft.sourceBudgetId }
    const alerts = container.budgetNotifications
    for (const actor of [owner, member, other.member]) {
        await alerts.set(target,actor,0,[60,90])
        const request = await client(f, actor)
        const response = await request('PUT',row.id + '/my-notifications',{ version: 0, enabled: true })
        expect(response.status).toBe(200)
    }
    await revoke()
    await db.user.update({ where: { id: other.member.getId() }, data: { telegramId: null } })
    await service.update(pid,owner,row.id,{ version: 1, enabled: false })
    await service.update(pid,owner,row.id,{ version: 2, enabled: true })
    const due = await load(row.id)
    await runner.run(due,due.nextStart)
    await runner.run(due,due.nextStart)
    const [run] = await runs(row.id)
    const subs = await db.budgetSubscription.findMany({ where: { cashboxBudgetId: run.cashboxBudgetId }, include: { reached: true } })
    expect(subs).toMatchObject([{ userId: owner.getId(), thresholds: [60,90], reached: [] }])
    await alerts.stop(owner)
    expect((await service.get(pid,owner,row.id)).notifications.enabled).toBe(false)
})

test('I11 Telegram both targets, confirmation, consent, history and HTTP parity', async () => {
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
            const match = screen.match(new RegExp('rb:[a-f0-9-]+:' + action + '"'))
            if (!match) throw Error('Missing button ' + action)
            return match[0].slice(0,-1)
        }
        const key = 'dialog:' + sender + ':' + sender

        await container.transferService.transferWithExternal(f.projectId, f.cashboxId,
            { type: 'expense', amount: '7000', categoryId: f.food.id }, f.owner)
        for (const kind of ['cashbox','category'] as const) {
            const ru = kind === 'cashbox'
            const budgetId = input(f,kind).sourceBudgetId
            await dialogStore().write(key, {
                user_id: f.owner.getId(), project_id: f.projectId, cashbox_id: 0, transaction_id: 0, member_id: 0,
                history: [], entityData: {}, ...{ __language_code: ru ? 'ru' : 'en' }
            })
            await click('rb:open:' + f.projectId)
            expect(screen).toContain(ru ? 'Автопродление' : 'Auto-renewal')
            for (const step of ['new',kind,'pick' + budgetId,'calendar','month','cap']) await click(button(step))
            await message('2000')
            expect(screen).toContain('12000')
            const create = button('create')
            const outage = spyOn(DialogStore.prototype,'read').mockRejectedValueOnce(Error('Redis offline'))
            try { await expect(click(create)).rejects.toThrow('Redis offline') } finally { outage.mockRestore() }
            expect(await db.budgetSchedule.count({ where: { projectId: f.projectId } })).toBe(ru ? 0 : 1)
            await click(create)
            await click(create)
            const rows = (await service.list(f.projectId,f.owner)).data.filter(r => r.kind === kind)
            expect(rows).toHaveLength(1)
            const row = rows[0]
            await container.budgetNotifications.set({ projectId: f.projectId, kind, budgetId },f.owner,0,[60,90])
            await click(button('yes'))
            await click(button('edit'))
            await click(button('cap'))
            await click(button('edit'))
            await click(button('cap'))
            await message('2100')
            const save = button('save')
            await click(save)
            await click(save)
            const path = String(row.id)
            expect(await (await request('GET',path)).json()).toMatchObject({
                data: { version: 2, carryCap: '2100', notifications: { enabled: true } }
            })
            await request('PATCH',path,{ version: 2, carryCap: '2000' })
            await runner.run(await load(row.id), start)
            await click(button('history'))
            expect(screen).toContain('12000')
            expect(await (await request('GET',path + '/runs')).json()).toMatchObject({
                data: [{ snapshot: { amount: '12000', carry: '2000' } }]
            })
        }
    } finally { mock.stop(true) }
},30000)

test('I11 scheduled job processes a due period once and pauses overflow or archived targets', async () => {
    const f = await fixture()
    const { owner, projectId: pid, cashboxId } = f
    const year = new Date().getUTCFullYear() + 1
    const now = new Date(Date.UTC(year,0,1,0,0,0,0))
    await container.budgetService.update(f.account.id, owner, { endDate: new Date(+now-1) }, cashboxId, pid)
    const row = await service.create(pid, owner, input(f), 'tick')
    const period = new Date(+now + row.id*60000)
    await runner.tick(period)
    await runner.tick(period)
    expect(await runs(row.id)).toHaveLength(1)
    const changed = await load(row.id)
    await service.update(pid, owner, row.id, { version: changed.version, baseAmount: '9'.repeat(35) })
    const due = await load(row.id)
    expect(await runner.run(due, due.nextStart)).toBe('paused')
    expect((await load(row.id)).reason).toBe('AMOUNT_OVERFLOW')
    expect(await runs(row.id)).toHaveLength(1)
    const group = await service.create(pid, owner, input(f,'category'),'archived')
    await container.catalog.update(pid,f.food.id,owner,{ archived: true })
    await runner.run(await load(group.id),start)
    expect((await load(group.id)).reason).toBe('ARCHIVED')
})

test('I11 delayed period includes earlier expenses and preserves the original schedule after editing dates', async () => {
    const f = await fixture()
    const { projectId: pid, owner, cashboxId } = f
    const row = await service.create(pid,owner,input(f),'delayed')
    const payment = await container.transferService.transferWithExternal(pid,cashboxId,{ amount: '200', type: 'expense' },owner)
    await db.transaction.update({ where: { id: payment.id }, data: { createdAt: new Date('2100-01-10') } })
    await runner.run(await load(row.id), later)
    const [first] = await runs(row.id)
    const budgetId = first.cashboxBudgetId
    if (!budgetId) throw Error('Missing result')
    const changeDate = (startDate: Date) => container.budgetService.update(budgetId, owner,
        { startDate }, cashboxId,pid)
    await expect(changeDate(new Date(+start-1))).rejects.toMatchObject({ status: 409 })
    const budget = await changeDate(new Date('2100-01-03'))
    expect(budget.spent).toBe('200')
    expect((await load(row.id)).nextStart).toEqual(later)
    await runner.run(await load(row.id),later)
    expect((await runs(row.id))[1].snapshot).toMatchObject({ spent: '200' })
})
