import { test, expect, afterAll, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import { assertTestTargets } from './guard'
import { period, revision, statusAt } from '../modules/project/src/modules/category-budgets/entity'
import { CategoryBudgetRepository } from '../modules/project/src/modules/category-budgets/repository'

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

const service = container.categoryBudgets
const password = 'budget-test'
const hash = await Bun.password.hash(password)
async function actor() {
    const row = await db.user.create({ data: {
        name: 'Budget', email: crypto.randomUUID() + '@example.test', password: hash
    } })
    return container.userService.getById(row.id)
}
const owner = await actor()
const startDate = '2020-01-01T00:00:00Z'
const endDate = '2099-12-31T23:59:59Z'
async function fixture() {
    const { id } = await db.project.create({ data: { title: 'Family', ownerId: owner.getId() } })
    const food = await container.catalog.create(id, owner, { title: 'Food' })
    const cafe = await container.catalog.create(id, owner, { title: 'Cafe', parentId: food.id })
    const input = { categoryId: food.id, amount: '1000', startDate, endDate }
    return { id, food, cafe, input }
}

async function client(pid: number, user?: typeof owner) {
    let cookie = ''
    if (user) {
        const res = await api.handle(new Request('http://localhost/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: user.getEmail(), password })
        }))
        expect(res.status).toBe(200)
        cookie = res.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    }
    return (method: string, path = '', body?: unknown) => api.handle(new Request(
        'http://localhost/project/' + pid + '/category-budgets' + path, {
            method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body)
        }))
}

test('I08 period bounds, validation and exact money', () => {
    const instant = new Date(startDate)
    const row = { ...period('2020-01-01T03:00:00+03:00', startDate), finishedAt: null }
    expect(statusAt(row, instant)).toBe('active')
    expect(statusAt(row, new Date(+instant + 1))).toBe('finished')
    expect(() => period('2020-02-30T00:00:00Z', endDate)).toThrow()
    expect(() => period(endDate, startDate)).toThrow()
    const amount = '12345678901234567890123456789012345.123456789012345678901234567891'
    expect(revision(row, false, { version: 1, amount }, instant).amount?.toFixed()).toBe(amount)
    for (const bad of ['0','1e-31','1e35','-10']) {
        expect(() => revision(row, false, { version: 1, amount: bad }, instant)).toThrow()
    }
})

test('I08 HTTP rights, isolation, races and release of the remaining interval', async () => {
    const { id, food, input } = await fixture()
    const foreign = await fixture()
    const send = await client(id, owner)
    expect((await (await client(id))('GET')).status).toBe(401)
    const docs = await api.handle(new Request('http://localhost/swagger/json'))
    expect(await docs.text()).toContain('/category-budgets')
    for (const patch of [{ amount: '0' }, { startDate: 'invalid' }, { userId: 7 }, { amount: null }, { amount: 10 }]) {
        expect((await send('POST','',{ ...input, ...patch })).status).toBe(422)
    }
    expect((await send('POST','',foreign.input)).status).toBe(404)
    await expect(Promise.resolve(db.categoryBudget.create({ data: {
        projectId: foreign.id, categoryId: food.id, startDate: new Date(startDate), endDate: new Date(endDate),
        amount: 1, createdById: owner.getId(), updatedById: owner.getId()
    } }))).rejects.toMatchObject({ code: 'P2003' })
    const create = () => send('POST','',input)
    const results = await Promise.all([create(), create()])
    expect(results.map(r => r.status).sort()).toEqual([201,409])
    expect((await create()).status).toBe(409)
    const rows = await service.list(id, owner)
    expect(rows.data).toHaveLength(1)
    const key = rows.data[0].id
    const path = '/' + key
    expect((await (await client(foreign.id, owner))('GET',path)).status).toBe(404)
    expect(await (await send('GET',path)).json()).toMatchObject({ data: { spent: '0', version: 1 } })
    expect((await send('GET','?limit=51')).status).toBe(422)
    expect((await send('PATCH',path,{ version: 1, finish: true, amount: '1' })).status).toBe(422)
    const edit = () => send('PATCH',path,{ version: 1, amount: '99' })
    expect((await Promise.all([edit(),edit()])).map(r => r.status).sort()).toEqual([200,409])
    const finish = () => send('PATCH',path,{ version: 2, finish: true })
    expect((await finish()).status).toBe(200)
    expect((await finish()).status).toBe(409)
    const closed = await service.get(id, owner, key)
    if (!closed.finishedAt) throw Error('Expected early termination')
    expect(closed.endDate).toBe(new Date(endDate).toISOString())
    const again = (offset: number) => send('POST','',{ ...input,
        startDate: new Date(Date.parse(closed.finishedAt ?? '') + offset).toISOString() })
    expect((await again(0)).status).toBe(409)
    expect((await again(1)).status).toBe(201)
    expect(await (await send('GET','?status=finished')).json()).toMatchObject({ data: [{ id: key }] })
})

test('I08 project expenses agree with summary, child and parent remain independent', async () => {
    const { id, food, cafe, input } = await fixture()
    const parent = await service.create(id, owner, input)
    const child = await service.create(id, owner, { ...input, categoryId: cafe.id, amount: '400' })
    const box = (title: string) => db.cashbox.create({ data: { projectId: id, title } })
    const a = await box('A')
    const b = await box('B')
    const transfer = container.transferService
    const tags = await Promise.all(['One','Two'].map(t => container.catalog.tag(id, owner, t)))
    await transfer.transferWithExternal(id, a.id, { type: 'expense', amount: '700', categoryId: food.id }, owner)
    const debit = await transfer.transferWithExternal(id, b.id, {
        type: 'expense', amount: '500', categoryId: cafe.id, tagIds: tags.map(t => t.id)
    }, owner)
    await transfer.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: '5' }, owner)
    const get = () => service.get(id, owner, parent.id)
    const full = await get()
    expect(full).toMatchObject({ spent: '1200', remaining: '-200', usedPercent: '120', dailyRecommendation: '0' })
    expect(await service.get(id, owner, child.id)).toMatchObject({ spent: '500', remaining: '-100', usedPercent: '125' })
    const report = await container.projectSummaryService.get(owner, {
        projectId: id, start: new Date(startDate), end: new Date(full.asOf), cashboxIds: undefined, includeClassification: true
    })
    expect(report.expensesByCategory).toEqual(expect.arrayContaining([
        expect.objectContaining({ categoryId: food.id, amount: '700' }),
        expect.objectContaining({ categoryId: cafe.id, amount: '500' })
    ]))
    await transfer.cancelTransaction(debit.id, owner, b.id, id)
    await db.cashbox.update({ where: { id: a.id }, data: { archivedAt: new Date() } })
    expect((await get()).spent).toBe('700')
    const failure = spyOn(CategoryBudgetRepository.prototype, 'expenses').mockImplementationOnce(() => {
        throw Error('private database details')
    })
    try {
        const res = await (await client(id, owner))('PATCH','/' + parent.id,{ version: 1, amount: '10' })
        expect(res.status).toBe(500)
        expect(await res.text()).not.toContain('private database details')
    } finally { failure.mockRestore() }
    expect(await get()).toMatchObject({ version: 1, amount: '1000' })
})

test('I08 historical reclassification, exact boundaries, reversal date and archived category', async () => {
    const { id, food, cafe, input } = await fixture()
    const other = await container.catalog.create(id, owner, { title: 'Misc' })
    const cashbox = await db.cashbox.create({ data: { projectId: id, title: 'Bank' } })
    const first = { ...input, endDate: '2020-01-31T23:59:59.999Z' }
    const a = await service.create(id, owner, first)
    const b = await service.create(id, owner, { ...first, categoryId: other.id })
    const c = await service.create(id, owner, { ...input, startDate: '2020-02-01T00:00:00Z' })
    const debit = async (amount: string, date: string) => {
        const row = await container.transferService.transferWithExternal(id, cashbox.id, {
            type: 'expense', amount, categoryId: food.id
        }, owner)
        return db.transaction.update({ where: { id: row.id }, data: { createdAt: new Date(date) } })
    }
    const moved = await debit('0.1', startDate)
    const cancelled = await debit('0.2', first.endDate)
    await container.transferService.cancelTransaction(cancelled.id, owner, cashbox.id, id)
    expect(await service.get(id, owner, a.id)).toMatchObject({ spent: '0.3', dailyRecommendation: null })
    expect(await service.get(id, owner, c.id)).toMatchObject({ spent: '-0.2', usedPercent: '-0.02', remaining: '1000.2' })
    await container.transferService.classify(id, cashbox.id, moved.id, owner, { version: 0, categoryId: other.id })
    expect((await service.get(id, owner, a.id)).spent).toBe('0.2')
    expect((await service.get(id, owner, b.id)).spent).toBe('0.1')
    await container.catalog.update(id, cafe.id, owner, { archived: true })
    await container.catalog.update(id, food.id, owner, { archived: true })
    await expect(service.update(id, owner, c.id, { version: 1, amount: '1' })).rejects.toMatchObject({ status: 409 })
    expect((await service.update(id, owner, c.id, { version: 1, finish: true })).status).toBe('finished')
    await expect(service.create(id, owner, { ...input, startDate: '2098-01-01T00:00:00Z' })).rejects.toMatchObject({ status: 409 })
})

test('I08 viewer cannot write, revoked membership cannot read', async () => {
    const { id, input } = await fixture()
    const member = await actor()
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const link = await db.projectMember.create({ data: { projectId: id, userId: member.getId(), roleId: role.id } })
    for (const entity of ['project','cashbox','transaction'] as const) {
        const key = { entity, setting: 'read' } as const
        const permission = await db.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        await db.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
    }
    const row = await service.create(id, owner, input)
    const request = await client(id, member)
    expect((await request('GET')).status).toBe(200)
    expect((await request('POST','',input)).status).toBe(403)
    expect((await request('PATCH','/' + row.id,{ version: 1, amount: '1' })).status).toBe(403)
    await db.projectMember.update({ where: { id: link.id }, data: { isDeleted: true } })
    expect((await request('GET','/' + row.id)).status).toBe(403)
})

test('I08 pagination, concurrent payment and one consistent snapshot', async () => {
    const { id, input, food } = await fixture()
    const box = await db.cashbox.create({ data: { projectId: id, title: 'Card' } })
    const row = await service.create(id, owner, input)
    const future = await service.create(id, owner, {
        ...input, startDate: '2100-01-01T00:00:00Z', endDate: '2100-02-01T00:00:00Z'
    })
    expect(future).toMatchObject({ status: 'planned', remainingDays: 0, spent: '0', dailyRecommendation: null })
    const page = await service.list(id, owner, { limit: 1 })
    expect(page.nextAfterId).toBe(row.id)
    expect(await service.list(id, owner, { afterId: row.id })).toMatchObject({ data: [{ id: future.id }], nextAfterId: null })
    const original = CategoryBudgetRepository.prototype.expenses
    const hook = spyOn(CategoryBudgetRepository.prototype, 'expenses').mockImplementationOnce(async (tx, budget, until) => {
        await container.transferService.transferWithExternal(id, box.id, {
            type: 'expense', amount: '150', categoryId: food.id
        }, owner)
        return original(tx, budget, until)
    })
    try {
        expect(await service.get(id, owner, row.id)).toMatchObject({ spent: '0', remaining: '1000' })
    } finally { hook.mockRestore() }
    expect(await service.get(id, owner, row.id)).toMatchObject({ spent: '150', remaining: '850' })
})

test('I08 Telegram read-only navigation, locales, outdated buttons and transport failures', async () => {
    const { createBot } = await import('../modules/bot/core/bot')
    const { dialogStore } = await import('../modules/bot/core/dialogs')
    const { id, input, cafe } = await fixture()
    const userId = owner.getId()
    const sender = 61000000 + userId
    await db.user.update({ where: { id: userId }, data: { telegramId: String(sender) } })
    const screens: string[] = []
    let offline = false
    const mock = Bun.serve({
        hostname: '127.0.0.1', port: 0,
        async fetch(req) {
            if (req.url.endsWith('editMessageText')) {
                if (offline) return Response.json({ ok: false, error_code: 400, description: 'test offline' })
                screens.push(await req.text())
            }
            return Response.json({ ok: true, result: true })
        }
    })
    try {
        const bot = createBot('123:test', { apiRoot: mock.url.origin })
        bot.botInfo = {
            id: 123, is_bot: true, first_name: 'Holder', username: 'test_bot',
            can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
            can_connect_to_business: false, has_main_web_app: false
        }
        const session = (locale: string) => dialogStore().write('dialog:' + sender + ':' + sender, {
            user_id: userId, project_id: id, cashbox_id: 0, transaction_id: 0, member_id: 0,
            history: [], entityData: {}, ...{ __language_code: locale }
        })
        await session('ru')
        let seq = 0
        const click = (data: string) => bot.handleUpdate({ update_id: ++seq, callback_query: {
            id: String(seq), data, chat_instance: 'private', from: { id: sender, is_bot: false, first_name: 'Test' },
            message: { date: 1, chat: { id: sender, type: 'private', first_name: 'Test' }, message_id: 1, text: 'screen' }
        } })
        const prefix = 'cb:' + id + ':'
        await click('project_' + id)
        const projectScreen = screens.at(-1)
        expect(projectScreen).toContain('budgets:' + id)
        expect(projectScreen).not.toContain('project_delete')
        expect(projectScreen).not.toContain(prefix)
        expect(projectScreen).toContain('asst:' + id + ':open')
        expect(projectScreen?.match(/callback_data/g)).toHaveLength(7)
        await click('budgets:' + (id + 1))
        expect(screens.at(-1)).toBe(projectScreen)
        await click('budgets:' + id)
        expect(screens.at(-1)).toContain('ba:open:' + id)
        expect(screens.at(-1)).toContain('rb:open:' + id)
        await click('project_' + id)
        await click('project_settings')
        expect(screens.at(-1)).toContain('project_delete')
        await click('back')
        expect(screens.at(-1)).toContain('budgets:' + id)
        await click('budgets:' + id)
        expect(screens.at(-1)).toContain(prefix + '0')
        await click(prefix + '0')
        expect(screens.at(-1)).toContain('budgets:' + id)
        expect(screens.at(-1)).toContain('В проекте пока нет')
        const parent = await service.create(id, owner, input)
        const child = await service.create(id, owner, { ...input, categoryId: cafe.id, amount: '400' })
        for (let i = 0; i < 7; i++) {
            const category = await container.catalog.create(id, owner, { title: 'Extra' + i })
            await service.create(id, owner, { ...input, categoryId: category.id })
        }
        for (const [categoryId, amount] of [[input.categoryId,'700'], [cafe.id,'500']] as const) {
            const box = await db.cashbox.create({ data: { projectId: id, title: 'Card' + amount } })
            await container.transferService.transferWithExternal(id, box.id, { type: 'expense', categoryId, amount }, owner)
        }
        const http = await client(id, owner)
        await session('en')
        await click(prefix + '0')
        const page = await service.list(id, owner, { limit: 8 })
        const next = prefix + page.nextAfterId
        expect(screens.at(-1)).toContain(next)
        await click(next)
        expect(screens.at(-1)).toContain('Extra6')
        for (const [row, spent] of [[parent,'1200'], [child,'500']] as const) {
            expect(await (await http('GET','/' + row.id)).json()).toMatchObject({ data: { spent } })
            await click(prefix + '0:' + row.id)
            expect(screens.at(-1)).toContain('Spent ' + spent)
            expect(screens.at(-1)).toContain('Back to list')
        }
        const size = screens.length
        offline = true
        await click(prefix + '0')
        expect(screens).toHaveLength(size)
        offline = false
        await click(prefix + '0')
        expect(screens).toHaveLength(size + 1)
        const { DialogStore } = await import('../modules/bot/core/dialog-store')
        const outage = spyOn(DialogStore.prototype, 'read').mockRejectedValueOnce(new Error('Redis offline'))
        try {
            await expect(click(prefix + '0:' + parent.id)).rejects.toThrow('Redis offline')
            expect(screens).toHaveLength(size + 1)
        } finally { outage.mockRestore() }
        await click(prefix + '0:' + parent.id)
        expect(screens).toHaveLength(size + 2)
        await db.user.update({ where: { id: userId }, data: { telegramId: null } })
        await click(prefix + '0:' + parent.id)
        expect(screens).toHaveLength(size + 2)
        expect(await db.categoryBudget.count({ where: { projectId: id } })).toBe(9)
    } finally { mock.stop(true) }
})
