import { test, expect, afterAll, spyOn } from 'bun:test'
import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { container } = await import('../modules/containers')
const { getRedis } = await import('../src/common/redis')
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(async () => {
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})

const password = 'favorite-test'
async function fixture() {
    const hash = await Bun.password.hash(password)
    async function author() {
        const row = await db.user.create({ data: {
            name: 'Author', email: crypto.randomUUID() + '@example.test', password: hash
        } })
        return container.userService.getById(row.id)
    }
    const owner = await author()
    const member = await author()
    async function project() {
        const p = await db.project.create({ data: { title: 'Family', ownerId: owner.getId() } })
        const box = await db.cashbox.create({ data: { projectId: p.id, title: 'Card' } })
        return { id: p.id, cashboxId: box.id }
    }
    const { id, cashboxId } = await project()
    const other = await project()
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    await db.projectMember.create({ data: { projectId: id, userId: member.getId(), roleId: role.id } })
    for (const [entity, setting] of [
        ['project','read'], ['cashbox','read'], ['transaction','read'], ['transaction','create']
    ] as const) {
        const key = { entity, setting } as const
        const permission = await db.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        await db.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
    }
    const category = await container.catalog.create(id, owner, { title: 'Food' })
    const tags = await Promise.all(['Tea','Shop'].map(title => container.catalog.tag(id, owner, title)))
    const input = { title: 'Coffee', type: 'expense' as const, amount: '450', description: 'Latte',
        cashboxId, categoryId: category.id, tagIds: tags.map(t => t.id) }
    return { id, input, owner, member, other, role }
}

test('T32.2 both authors may post, unrelated project denies the member', async () => {
    const f = await fixture()
    const authorize = (pid: number, actor: typeof f.member) => container.projectService.authorize(pid, actor,
        ['project:read','cashbox:read','transaction:read','transaction:create'])
    await authorize(f.id, f.owner)
    await authorize(f.id, f.member)
    await expect(authorize(f.other.id, f.member)).rejects.toMatchObject({ status: 403 })
})

test('T32.3 project foreign keys and tag positions roll back the entire write', async () => {
    const { id: projectId, member, input, other } = await fixture()
    const { tagIds, ...fields } = input
    const base = { ...fields, userId: member.getId(), projectId, createKey: 'key', fingerprint: 'hash' }
    await expect(Promise.resolve(db.favoriteTransaction.create({ data: { ...base, cashboxId: other.cashboxId } })))
        .rejects.toMatchObject({ code: 'P2003' })
    await expect(db.$transaction(async tx => {
        const row = await tx.favoriteTransaction.create({ data: base })
        await tx.favoriteTag.createMany({ data: tagIds.map(tagId => ({ projectId, tagId, favoriteId: row.id, position: 0 })) })
    })).rejects.toMatchObject({ code: 'P2002' })
    expect(await db.favoriteTransaction.count({ where: { projectId } })).toBe(0)
})

const favorites = container.favorites
test('T32.2–4 private records, exact replay, foreign links and optimistic locking', async () => {
    const { id, member, owner, input, other } = await fixture()
    const create = () => favorites.create(id, member, input, 'first')
    const [row, replay] = await Promise.all([create(), create()])
    expect(row).toEqual(replay)
    expect(row).toMatchObject({ ...input, version: 0, available: true })
    expect((await favorites.list(id, owner)).data).toEqual([])
    await expect(favorites.get(id, owner, row.id)).rejects.toMatchObject({ status: 404 })
    await expect(favorites.remove(id, owner, row.id, 0)).rejects.toMatchObject({ status: 404 })
    await expect(favorites.create(id, member, { ...input, title: 'X' }, 'first')).rejects.toMatchObject({ status: 409 })
    const category = await container.catalog.create(other.id, owner, { title: 'Other' })
    const tag = await container.catalog.tag(other.id, owner, 'Other')
    for (const patch of [{ categoryId: category.id }, { cashboxId: other.cashboxId }, { tagIds: [tag.id] }])
        await expect(favorites.update(id, member, row.id, { version: 0, ...patch })).rejects.toMatchObject({ status: 404 })
    await expect(favorites.update(id, member, row.id, { version: 0, tagIds: [tag.id, tag.id] }))
        .rejects.toMatchObject({ status: 422 })
    const edits = await Promise.allSettled(['A','B'].map(title => favorites.update(id, member, row.id, { version: 0, title })))
    expect(edits.filter(e => e.status === 'fulfilled')).toHaveLength(1)
    expect(edits.find(e => e.status === 'rejected')?.reason.status).toBe(409)
    expect((await create()).version).toBe(1)
    await favorites.remove(id, member, row.id, 1)
    await expect(create()).rejects.toMatchObject({ status: 409 })
})

const { Elysia } = await import('elysia')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { swaggerPlugin } = await import('../src/plugins/swagger')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(users).use(projects)

async function client(pid: number, email?: string) {
    let cookie = ''
    if (email) {
        const res = await api.handle(new Request('http://localhost/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password })
        }))
        expect(res.status).toBe(200)
        cookie = res.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    }
    return (method: string, path = '', body?: unknown, key?: string) => api.handle(new Request(
        'http://localhost/project/' + pid + '/favorites' + path, {
            method, headers: { cookie, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
            body: JSON.stringify(body)
        }))
}

test('T32.1–4 HTTP CRUD, Swagger, pagination, strict fields, ownership and replay', async () => {
    const { id, member, owner, input, other } = await fixture()
    const request = await client(id, member.getEmail())
    const outsider = await client(id, owner.getEmail())
    const anonymous = await client(id)
    expect((await anonymous('GET')).status).toBe(401)
    const docs = await api.handle(new Request('http://localhost/swagger/json'))
    expect(await docs.text()).toContain('/favorites')
    expect((await request('POST','',input)).status).toBe(422)
    for (const bad of [{ type: 'transfer' }, { title: '  ' }, { amount: 10 }, { amount: '0' },
        { userId: 1 }, { tagIds: [1,1] }, { tagIds: Array.from({length:11}, (_,i) => i+1) }])
        expect((await request('POST','',{ ...input, ...bad },'invalid')).status).toBe(422)
    expect((await request('POST','',{ ...input, cashboxId: other.cashboxId },'foreign')).status).toBe(404)
    const create = () => request('POST','',input,'one')
    const first = await create()
    expect(first.status).toBe(200)
    const body = await first.json()
    if (!body || typeof body !== 'object' || !('data' in body)) throw Error('Expected favorite')
    const { data } = body
    if (!data || typeof data !== 'object' || !('id' in data)) throw Error('Missing id')
    expect(data).toMatchObject(input)
    expect(data).not.toHaveProperty('userId')
    const path = '/' + data.id
    expect(await (await create()).json()).toEqual({ data })
    expect((await outsider('GET',path)).status).toBe(404)
    expect((await request('GET',path)).status).toBe(200)
    expect((await request('POST','',input,'two')).status).toBe(200)
    expect(await (await request('GET','?limit=1')).json()).toEqual({ data: [data], nextAfterId: data.id })
    expect(await (await request('GET','?afterId=' + data.id)).json()).toMatchObject({
        data: [{ title: input.title }], nextAfterId: null
    })
    expect((await request('PATCH',path,{ version: 0 })).status).toBe(422)
    const edit = await request('PATCH',path,{ version: 0, description: null, categoryId: null, tagIds: [] })
    expect(await edit.json()).toMatchObject({ data: { version: 1, amount: '450', description: null, categoryId: null, tagIds: [] } })
    expect((await request('DELETE',path+'?version=0')).status).toBe(409)
    expect((await request('DELETE',path+'?version=1')).status).toBe(200)
    expect((await request('GET',path)).status).toBe(404)
})

test('T32.5–8 HTTP payment is atomic, scoped and replayable after edits and deletion', async () => {
    const { id, member, owner, input, role } = await fixture()
    const row = await favorites.create(id, member, input, 'buy')
    const request = await client(id, member.getEmail())
    const path = '/' + row.id + '/apply'
    const pay = (amount = '500', key = 'buy') => request('POST', path, { version: 0, amount }, key)
    expect((await (await client(id))('POST',path,{ version: 0 },'key')).status).toBe(401)
    expect((await (await client(id, owner.getEmail()))('POST',path,{ version: 0 },'key')).status).toBe(404)
    expect((await request('POST',path,{ version: 0 })).status).toBe(422)
    expect((await request('POST',path,{ version: 0, title: 'other' },'buy')).status).toBe(422)
    const [a,b] = await Promise.all([pay(), pay('500.00')])
    expect(a.status).toBe(200)
    const result = await a.json()
    expect(await b.json()).toEqual(result)
    expect((await pay('501')).status).toBe(409)
    const where = { cashboxId: input.cashboxId }
    const rows = await db.transaction.findMany({ where })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ categoryId: input.categoryId, tagId: input.tagIds[0], description: input.description })
    expect(rows[0].amount.toFixed()).toBe('500')
    expect(await db.tagSetMember.count({ where: { projectId: id, tagId: input.tagIds[1] } })).toBe(1)
    expect(await db.balanceEvent.count({ where })).toBe(1)
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: input.cashboxId } })).balance.toFixed()).toBe('-500')
    expect(await favorites.get(id, member, row.id)).toEqual(row)
    expect((await request('POST',path,{ version: 0 },'second')).status).toBe(200)
    expect(await db.transaction.count({ where })).toBe(2)
    await favorites.update(id, member, row.id, { version: 0, title: 'new' })
    expect(await (await pay()).json()).toEqual(result)
    expect((await pay('500','stale')).status).toBe(409)
    await favorites.remove(id, member, row.id, 1)
    expect((await pay('500','deleted')).status).toBe(409)
    expect(await (await pay()).json()).toEqual(result)
    await db.rolePermissions.deleteMany({ where: { roleId: role.id, permission: { setting: 'create' } } })
    expect((await pay()).status).toBe(403)
    expect(await db.transaction.count({ where })).toBe(2)
})

test('T32.7–8 unavailable references and failed payment roll back all writes', async () => {
    const { id, member, input } = await fixture()
    const row = await favorites.create(id, member, input, 'key')
    const pay = () => container.transferService.applyFavorite(id, row.id, member, { version: 0 }, 'key')
    await db.$executeRaw`ALTER TABLE balance_event ADD CONSTRAINT test_favorite_failure CHECK (false) NOT VALID`
    try {
        await expect(pay()).rejects.toThrow()
    } finally { await db.$executeRaw`ALTER TABLE balance_event DROP CONSTRAINT test_favorite_failure` }
    expect(await db.ledgerRequest.count({ where: { authorId: member.getId() } })).toBe(0)
    await db.category.update({ where: { id: input.categoryId }, data: { archivedAt: new Date() } })
    await expect(pay()).rejects.toMatchObject({ status: 409 })
    expect((await favorites.get(id, member, row.id)).available).toBe(false)
    await db.category.update({ where: { id: input.categoryId }, data: { archivedAt: null } })
    await db.cashbox.update({ where: { id: input.cashboxId }, data: { archivedAt: new Date() } })
    await expect(pay()).rejects.toMatchObject({ status: 409 })
    expect(await db.transaction.count({ where: { authorId: member.getId() } })).toBe(0)
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: input.cashboxId } })).balance.toFixed()).toBe('0')
})

const { createBot } = await import('../modules/bot/core/bot')
const { dialogStore } = await import('../modules/bot/core/dialogs')
type Screen = { text: string, reply_markup?: { inline_keyboard: { text: string, callback_data: string }[][] } }
const screens: Screen[] = []
const mock = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
        if (!request.url.endsWith('answerCallbackQuery')) screens.push(await request.json() as Screen)
        return Response.json({ ok: true, result: true })
    }
})
afterAll(() => { mock.stop(true) })

async function telegram(pid: number, userId: number, locale = 'ru') {
    const id = 51000000 + userId
    await db.user.update({ where: { id: userId }, data: { telegramId: String(id) } })
    const bot = createBot('123:test', { apiRoot: mock.url.origin })
    bot.botInfo = {
        id: 123, is_bot: true, first_name: 'Holder', username: 'test_bot',
        can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
        can_connect_to_business: false, has_main_web_app: false
    }
    await dialogStore().write('dialog:' + id + ':' + id, {
        user_id: userId, project_id: pid, cashbox_id: 0, transaction_id: 0, member_id: 0,
        history: [], entityData: {}, ...{ __language_code: locale }
    })
    let seq = 0
    const from = { id, is_bot: false, first_name: 'Test' }
    const chat = { id, type: 'private' as const, first_name: 'Test' }
    const message = { date: Math.floor(Date.now()/1000), chat, message_id: 1 }
    const text = (value: string) => bot.handleUpdate({ update_id: ++seq, message: { ...message, from, text: value } })
    const click = (data: string) => bot.handleUpdate({ update_id: ++seq,
        callback_query: { id: String(seq), data, from, chat_instance: 'private', message: { ...message, text: 'screen' } }
    })
    const last = () => screens[screens.length-1]
    function button(label: string) {
        const key = last().reply_markup?.inline_keyboard.flat().find(b => b.text === label)
        if (!key) throw Error('Missing ' + label + ' on ' + JSON.stringify(last()))
        return key.callback_data
    }
    await click('project_' + pid)
    await click(button(locale === 'ru' ? 'Избранное' : 'Favorites'))
    return { text, click, button, last, press: (label: string) => click(button(label)) }
}

test('T32.1–2 T32.5–8 HTTP to bot, isolated preview, one-time amount, Redis and deletion', async () => {
    const { id, member, owner, input } = await fixture()
    const http = await client(id, member.getEmail())
    expect((await http('POST','',input,'http')).status).toBe(200)
    const [row] = (await favorites.list(id, member)).data
    const path = '/' + row.id
    const other = await telegram(id, owner.getId(), 'en')
    expect(other.last().text).toContain('No templates')
    const bot = await telegram(id, member.getId())
    const stolen = bot.button('Coffee')
    const before = screens.length
    await other.click(stolen)
    expect(screens).toHaveLength(before)
    await bot.press('Coffee')
    expect(bot.last().text).toContain('Tea, Shop')
    await bot.press('Редактировать')
    await bot.press('Название шаблона')
    await bot.text('Morning')
    await bot.press('Сохранить')
    expect(await (await http('GET',path)).json()).toMatchObject({ data: { title: 'Morning', version: 1 } })
    await bot.press('Morning')
    const stale = bot.button('Подтвердить')
    await bot.press('Изменить сумму')
    await bot.text('500')
    expect(bot.last().text).toContain('500')
    const confirm = bot.button('Подтвердить')
    await bot.click(stale)
    const failure = spyOn(redis, 'eval').mockRejectedValueOnce(new Error('offline'))
    try { await bot.click(confirm) } finally { failure.mockRestore() }
    const where = { cashboxId: input.cashboxId }
    expect(await db.transaction.count({ where })).toBe(0)
    await Promise.all([bot.click(confirm), bot.click(confirm)])
    expect(await db.transaction.count({ where })).toBe(1)
    expect((await db.transaction.findFirstOrThrow({ where })).amount.toFixed()).toBe('500')
    expect(await db.balanceEvent.count({ where })).toBe(1)
    await bot.click('fav:open')
    await bot.press('Morning')
    expect(bot.last().text).toContain('450')
    await bot.press('Отменить')
    await bot.press('Morning')
    await favorites.update(id, member, row.id, { version: 1, title: 'Changed' })
    await bot.press('Подтвердить')
    expect(bot.last().text).toContain('изменился')
    await bot.press('Changed')
    await bot.press('Удалить')
    await bot.press('Удалить')
    expect((await http('GET',path)).status).toBe(404)
    expect(await db.transaction.count({ where })).toBe(1)
    expect(bot.last().text).toContain('Список пока пуст')
}, 15000)

test('T32.1 English bot creates a template without a payment, HTTP reads it', async () => {
    const { id, member, input } = await fixture()
    const bot = await telegram(id, member.getId(), 'en')
    await bot.press('Add template')
    await bot.text('Train')
    await bot.press('Expense')
    await bot.text('9,55')
    await bot.press('None')
    await bot.press('Card')
    await bot.press('Food')
    await bot.press('Shop')
    await bot.press('Tea')
    await bot.press('Done')
    await bot.press('Save')
    expect(bot.button('Train')).toContain('fav:')
    const http = await client(id, member.getEmail())
    expect(await (await http('GET')).json()).toMatchObject({ data: [{
        title: 'Train', amount: '9.55', categoryId: input.categoryId, tagIds: [...input.tagIds].reverse()
    }] })
    expect(await db.transaction.count({ where: { authorId: member.getId() } })).toBe(0)
})
