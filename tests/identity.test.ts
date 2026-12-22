import { afterAll, expect, test } from 'bun:test'
import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { container } = await import('../modules/containers')
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
let stopMock: (() => void) | undefined
afterAll(async () => {
    stopMock?.()
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})

function field(value: unknown, key: string): unknown {
    if (!value || typeof value !== 'object' || !(key in value)) throw Error('Missing ' + key)
    return Reflect.get(value, key)
}
function token(value: unknown, name = 'token') {
    const result = field(field(value, 'data'), name)
    if (typeof result !== 'string') throw Error('Missing token')
    return result
}

async function readCode(email: string) {
    const base = 'http://mailpit:8025/api/v1'
    for (let i = 0; i < 20; i++) {
        const messages = field(await fetch(base + '/messages').then(r => r.json()), 'messages')
        if (!Array.isArray(messages)) throw Error('Invalid Mailpit response')
        const msg = messages.find((m: { To: { Address: string }[] }) => m.To[0].Address === email)
        if (msg) {
            const Text = field(await fetch(base + '/message/' + msg.ID).then(r => r.json()), 'Text')
            if (typeof Text !== 'string') throw Error('Missing message text')
            const match = /подтверждения: (\d{6})/.exec(Text)
            if (match) return match[1]
        }
        await Bun.sleep(50)
    }
    throw Error('Mailpit did not receive confirmation')
}

const address = () => crypto.randomUUID() + '@example.test'
async function createUser() {
    const row = await db.user.create({ data: { name: 'Test', email: address(), password: 'unused' } })
    return container.userService.getById(row.id)
}

test('T05.1 register and accept a scoped invitation via Mailpit', async () => {
    const { registerService, inviteService } = container
    const email = address()
    await registerService.sendVerify(email, 'test')
    const { verifyToken } = await registerService.checkVerify(email, await readCode(email))
    const data = { email, verify_code: verifyToken, password: 'example-password', name: 'Owner' }
    const owner = await registerService.registerNewUser(data)
    await expect(registerService.registerNewUser(data)).rejects.toThrow('INVALID_CONFIRMATION')
    const recipient = await createUser()
    const { id } = await db.project.create({ data: { title: 'Private', ownerId: owner.getId() } })
    await db.memberRole.upsert({ where: { name: 'viewer' }, create: { name: 'viewer', isDefault: true }, update: { isDefault: true } })
    await inviteService.sendInviteToUser(id, recipient.getEmail(), owner)
    const code = await readCode(recipient.getEmail())
    await expect(inviteService.acceptInvite(id, code, owner)).rejects.toThrow('INVALID_CONFIRMATION')
    const member = await inviteService.acceptInvite(id, code, recipient)
    expect(member.getRole().name).toBe('viewer')
    await expect(inviteService.acceptInvite(id, code, recipient)).rejects.toThrow('INVALID_CONFIRMATION')
})

test('T05.2 SMTP failure invalidates pending code', async () => {
    const email = address()
    const before = await db.confirmation.count()
    const port = process.env.SMTP_PORT
    try {
        process.env.SMTP_PORT = '1'
        await expect(container.registerService.sendVerify(email, 'test')).rejects.toThrow('DELIVERY_FAILED')
    } finally { process.env.SMTP_PORT = port }
    expect(await db.confirmation.count()).toBe(before)
    await expect(container.registerService.sendVerify(email, 'test')).rejects.toThrow('RATE_LIMIT')
})

const { Elysia } = await import('elysia')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const { swaggerPlugin } = await import('../src/plugins/swagger')
const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(users).use(projects)
test('frontend API contracts are published in Swagger', async () => {
    const docs = await request('/swagger/json')
    const paths = field(await docs.json(), 'paths')
    expect(field(paths, '/user/telegram')).toHaveProperty('delete')
    expect(field(paths, '/user/telegram')).toHaveProperty('get')
    expect(field(paths, '/project/{pid}/membership/roles')).toHaveProperty('get')
    function successSchema(path: string, method = 'get') {
        const operation = field(field(paths, path), method)
        const response = field(field(operation, 'responses'), '200')
        return JSON.stringify(field(field(response, 'content'), 'application/json'))
    }

    const history = successSchema('/project/{pid}/cashbox/{cid}/transaction/')
    for (const key of ['createdAt', 'cancellationStatus', 'originalId', 'compensationId']) {
        expect(history).toContain(JSON.stringify(key))
    }
    expect(successSchema('/project/{pid}/summary')).toContain('"expensesByCategory"')
    expect(successSchema('/project/{pid}/membership/roles')).toContain('"isDefault"')
    expect(successSchema('/user/telegram')).toContain('"botUsername"')
    expect(successSchema('/user/telegram', 'delete')).toContain('"linked"')
})
function request(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return api.handle(new Request('http://localhost' + path, {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body)
    }))
}
test('BF10 authenticated status, confirmation, revocation and subscription cleanup', async () => {
    const email = address()
    const password = 'example-password'
    const recipient = '7' + Date.now()
    const user = await db.user.create({ data: {
        email, name: 'Owner', password: await Bun.password.hash(password), telegramId: recipient, telegram: 'u' + recipient
    } })
    const session = cookies(await request('/auth/login', { email, password }))
    const path = '/user/telegram'
    const status = () => request(path, undefined, session)
    const unlink = () => request(path, { confirm: true }, session, 'DELETE')
    expect((await request(path)).status).toBe(401)
    expect((await request(path, { confirm: true }, '', 'DELETE')).status).toBe(401)
    expect((await request(path, { confirm: false }, session, 'DELETE')).status).toBe(422)
    const response = await status()
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ data: { linked: true, botUsername: null } })
    const pending = token(await (await request(path + '/link', { confirmReplacement: true }, session)).json())
    const userId = user.id
    const { id: projectId } = await db.project.create({ data: { title: 'Private', ownerId: userId } })
    const { id: cashboxId } = await db.cashbox.create({ data: { projectId, title: 'Main' } })
    const budget = await db.cashboxBudget.create({ data: {
        cashboxId, amount: '100', startDate: new Date('2020-01-01'), endDate: new Date('2099-12-31')
    } })
    const actor = await container.userService.getById(userId)
    await db.operationSubscription.create({ data: { projectId, userId, recipient, enabled: true } })
    await db.dailySubscription.create({ data: { projectId, userId, recipient, enabled: true, nextRunAt: new Date() } })
    await container.budgetNotifications.set({ projectId, kind: 'cashbox', budgetId: budget.id },actor,0,[80])
    const series = await container.recurring.create(projectId,actor,{
        kind: 'cashbox', sourceBudgetId: budget.id, frequency: 'month', mode: 'calendar'
    }, 'link-test')
    await container.recurring.consent(projectId,actor,series.id,true,0)
    for (const result of await Promise.all([unlink(),unlink()])) {
        expect(result.status).toBe(200)
        expect(await result.json()).toEqual({ data: { linked: false } })
    }
    expect(await (await status()).json()).toEqual({ data: { linked: false, botUsername: null } })
    await expect(container.userService.bindTelegram(pending,recipient)).rejects.toThrow('INVALID_CONFIRMATION')
    expect(await db.user.findUniqueOrThrow({ where: { id: userId }, select: { telegram: true, telegramId: true } }))
        .toEqual({ telegram: null, telegramId: null })
    expect(await db.operationSubscription.findFirstOrThrow({ where: { userId } }))
        .toMatchObject({ enabled: false, recipient: null, revision: 2 })
    expect(await db.dailySubscription.findFirstOrThrow({ where: { userId } }))
        .toMatchObject({ enabled: false, nextRunAt: null, revision: 2 })
    expect(await db.budgetSubscription.findFirstOrThrow({ where: { userId } })).toMatchObject({ enabled: false, version: 2 })
    expect(await db.budgetConsent.findFirstOrThrow({ where: { userId } })).toMatchObject({ enabled: false, version: 2 })
})

test('BF09 role options match assignment and exclude owner', async () => {
    const password = 'example-password'
    const account = async () => {
        const email = address()
        const { id } = await db.user.create({ data: { email, name: 'User', password: await Bun.password.hash(password) } })
        return { id, session: cookies(await request('/auth/login', { email, password })) }
    }
    const admin = await account()
    const reader = await account()
    const { id: projectId } = await db.project.create({ data: { title: 'Roles', ownerId: admin.id } })
    const owner = await db.memberRole.upsert({ where: { name: 'owner' }, create: { name: 'owner' }, update: {} })
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const next = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const link = await db.projectMember.create({ data: { projectId, userId: reader.id, roleId: role.id } })
    const base = '/project/' + projectId + '/membership/'
    expect((await request(base + 'roles')).status).toBe(401)
    expect((await request(base + 'roles', undefined, reader.session)).status).toBe(403)
    const response = await request(base + 'roles', undefined, admin.session)
    expect(response.status).toBe(200)
    const roles = field(await response.json(), 'data')
    if (!Array.isArray(roles)) throw Error('Missing roles')
    expect(roles).toContainEqual({ id: next.id, name: next.name, isDefault: false })
    expect(roles.some(row => row.name === 'owner')).toBe(false)
    const assign = (roleId: number) => request(base + link.id + '/role', { roleId }, admin.session, 'PATCH')
    expect((await assign(owner.id)).status).toBe(404)
    expect((await assign(next.id)).status).toBe(200)
    expect((await db.projectMember.findUniqueOrThrow({ where: { id: link.id } })).roleId).toBe(next.id)
})

function cookies(response: Response) {
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
}

test('T06.1 and T06.2 reset revokes access and refresh, replay cannot change password', async () => {
    const email = address()
    const old = { email, password: 'old-password' }
    await db.user.create({ data: { email, name: 'Owner', password: await Bun.password.hash(old.password) } })
    const session = cookies(await request('/auth/login', old))
    expect(session).toContain('refresh_token=')
    expect((await request('/user/me', undefined, session)).status).toBe(200)
    expect((await request('/user/password/reset/send', { email })).status).toBe(200)
    const reset = { email, verify_code: await readCode(email), password: 'new-password' }
    expect((await request('/user/password/reset/check', reset)).status).toBe(200)
    expect((await request('/user/me', undefined, session)).status).toBe(401)
    expect((await request('/auth/refresh', {}, session)).status).toBe(401)
    expect((await request('/auth/login', old)).ok).toBe(false)
    const fresh = cookies(await request('/auth/login', { email, password: reset.password }))
    expect((await request('/user/password/reset/check', { ...reset, password: old.password })).status).toBe(422)
    expect((await request('/user/me', undefined, fresh)).status).toBe(200)
})

test('T02.1 and T02.2 authenticated link, replay, explicit replacement and Telegram identity', async () => {
    const email = address()
    const password = 'example-password'
    const { id } = await db.user.create({ data: { email, name: 'Owner', password: await Bun.password.hash(password) } })
    const session = cookies(await request('/auth/login', { email, password }))
    const path = '/user/telegram/link'
    expect((await request(path, {})).status).toBe(401)
    const firstLink = token(await request(path, {}, session).then(r => r.json()))
    const { userService } = container
    const telegramId = String(900000 + id)
    await expect(userService.bindTelegram(String(id), telegramId)).rejects.toThrow('INVALID_CONFIRMATION')
    await userService.bindTelegram(firstLink, telegramId)
    await expect(userService.bindTelegram(firstLink, telegramId)).rejects.toThrow('INVALID_CONFIRMATION')
    expect((await request(path, {}, session)).status).toBe(409)
    expect((await userService.getTelegramUser({ telegramId }))?.getId()).toBe(id)
    await db.confirmationLimit.updateMany({ data: { sent: [] } })
    const replacement = await request(path, { confirmReplacement: true }, session).then(r => r.json())
    await userService.bindTelegram(token(replacement), telegramId + '1')
    expect(await userService.getTelegramUser({ telegramId })).toBeNull()
})

test('T09.1 and T09.2 same role matrix on HTTP and Telegram, revoked and mismatched resources', async () => {
    const { transactionServiveTg: bot } = await import('../modules/bot/entities/transaction/service')
    const password = 'example-password'
    const hash = await Bun.password.hash(password)
    const actors = await Promise.all(['owner','editor','viewer','outsider'].map(async name => {
        const email = address()
        const { id } = await db.user.create({ data: { email, password: hash, name } })
        return { id, name, session: cookies(await request('/auth/login', { email, password })) }
    }))
    const [owner, editor] = actors
    const project = await db.project.create({ data: { title: 'Private', ownerId: owner.id } })
    const other = await db.project.create({ data: { title: 'Other', ownerId: actors[3].id } })
    const accounts = await Promise.all([project, project, other].map(({ id }) =>
        db.cashbox.create({ data: { title: 'Account', projectId: id } })))
    const [account, second, foreign] = accounts
    for (const actor of actors.slice(1, 3)) {
        const role = await db.memberRole.upsert({
            where: { name: actor.name }, create: { name: actor.name }, update: {}
        })
        const rights = [{ entity: 'cashbox', setting: 'read' }, { entity: 'transaction', setting: 'create' }] as const
        for (const right of rights.slice(0, actor === editor ? 2 : 1)) {
            const permission = await db.permission.upsert({
                where: { entity_setting: right }, create: right, update: {}
            })
            await db.rolePermissions.createMany({ data: [{ roleId: role.id, permissionId: permission.id }], skipDuplicates: true })
        }
        await db.projectMember.create({ data: { userId: actor.id, projectId: project.id, roleId: role.id } })
    }
    const path = (id: number) => '/project/' + project.id + '/cashbox/' + id + '/transaction'
    const body = { type: 'income', amount: 10 }
    const send = (actor: typeof owner, id = account.id) => request(path(id) + '/external', body, actor.session)
    const telegram = (actor: typeof owner, id = account.id) => bot.moneyTransfer({
        session: { user_id: actor.id, project_id: project.id, cashbox_id: id, entityData: body }
    } as Parameters<typeof bot.moneyTransfer>[0])
    for (const actor of actors.slice(0, 2)) {
        expect((await send(actor)).status).toBe(200)
        await telegram(actor)
    }
    await db.projectMember.updateMany({ where: { projectId: project.id, userId: editor.id }, data: { isDeleted: true } })
    for (const actor of actors.slice(1)) {
        expect((await send(actor)).status).toBe(403)
        await expect(telegram(actor)).rejects.toThrow('ACCESS_DENIED')
    }
    expect((await send(owner, foreign.id)).status).toBe(404)
    await expect(telegram(owner, foreign.id)).rejects.toThrow()
    const leg = await db.transaction.findFirstOrThrow({ where: { cashboxId: account.id } })
    expect((await request(path(second.id) + '/' + leg.id + '/cancel', {}, owner.session)).status).toBe(404)
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: account.id } })).balance.toString()).toBe('40')
    expect(await db.transaction.count({ where: { cashboxId: { in: [second.id, foreign.id] } } })).toBe(0)
}, 15000)

test('2.6 HTTP registration, invite, simulated Telegram and password recovery', async () => {
    const { createBot } = await import('../modules/bot/core/bot')
    const replies: string[] = []
    const mock = Bun.serve({
        hostname: '127.0.0.1', port: 0,
        fetch(req) {
            replies.push(new URL(req.url).pathname.split('/').pop() ?? '')
            return Response.json({ ok: true, result: true })
        }
    })
    const bot = createBot('123:test', { apiRoot: mock.url.origin })
    const { BotService } = await import('../modules/bot/services/bot.service')
    const adapter = new BotService(bot)
    expect(adapter.username()).toBeNull()
    bot.botInfo = {
        id: 123, is_bot: true, first_name: 'Holder', username: 'holder_test_bot',
        can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
        can_connect_to_business: false, has_main_web_app: false
    }
    expect(adapter.username()).toBe('holder_test_bot')
    stopMock = () => mock.stop(true)
    const email = address()
    expect((await request('/register/send', { email })).status).toBe(200)
    const verify = await request('/register/check', { email, verify_code: await readCode(email) }).then(r => r.json())
    const registration = await request('/register/', {
        email, name: 'Owner', password: 'owner-password', verify_code: token(verify, 'verifyToken')
    })
    const session = cookies(registration)
    const ownerId = field(field(await registration.json(), 'data'), 'id')
    if (typeof ownerId !== 'number') throw Error('Missing owner')
    const { id } = await db.project.create({ data: { title: 'Private', ownerId } })
    const recipient = await createUser()
    const invite = '/project/' + id + '/membership/invite/send'
    expect((await request(invite, { email: recipient.getEmail() }, session)).status).toBe(200)
    await container.inviteService.acceptInvite(id, await readCode(recipient.getEmail()), recipient)
    const link = await request('/user/telegram/link', {}, session).then(r => r.json())
    const chatId = 800000 + ownerId
    const from = { id: chatId, first_name: 'Test', is_bot: false }
    const chat = { id: chatId, first_name: 'Test', type: 'private' as const }
    await bot.handleUpdate({ update_id: 1, message: {
        chat, from, date: 1, message_id: 1, text: '/start ' + token(link),
        entities: [{ type: 'bot_command', offset: 0, length: 6 }]
    } })
    expect(replies).toContain('sendMessage')
    expect((await container.userService.getById(ownerId)).getTelegramId()).toBe(String(chatId))
    const restarted = createBot('123:test', { apiRoot: mock.url.origin })
    restarted.botInfo = bot.botInfo
    await restarted.handleUpdate({ update_id: 3, callback_query: {
        id: 'legacy', from, chat_instance: 'old', data: 'member_delete',
        message: { chat, date: 1, message_id: 1, text: 'old' }
    } })
    expect(replies).toContain('answerCallbackQuery')
    const callback = (data: string, update_id: number) => restarted.handleUpdate({
        update_id, callback_query: { id: String(update_id), from, chat_instance: 'menu', data,
            message: { chat, date: 1, message_id: 1, text: 'menu' } }
    })
    await callback('project_' + id, 4)
    await callback('project_delete', 5)
    expect(replies).toContain('editMessageText')
    const resumed = createBot('123:test', { apiRoot: mock.url.origin })
    resumed.botInfo = bot.botInfo
    await resumed.handleUpdate({ update_id: 6, callback_query: {
        id: 'cancel', from, chat_instance: 'menu', data: 'cancel',
        message: {chat, date: 1, message_id: 1, text: 'menu'}
    } })
    expect((await db.project.findUniqueOrThrow({where:{id}})).archivedAt).toBeNull()
    const invited = await createUser()
    const telegram = 'test_' + invited.getId()
    await db.user.update({where:{id:invited.getId()},data:{telegram, telegramId:String(900000 + invited.getId())}})
    await callback('project_' + id, 7)
    await callback('member_invite', 8)
    await resumed.handleUpdate({update_id:9, message:{
        chat, from, date:1, message_id:2, text:'@' + telegram
    }})
    expect(await db.projectMember.count({where:{projectId:id,userId:invited.getId()}})).toBe(1)
    await db.confirmationLimit.updateMany({ data: { sent: [] } })
    await request('/user/password/reset/send', { email })
    const reset = { email, password: 'updated-password', verify_code: await readCode(email) }
    expect((await request('/user/password/reset/check', reset)).status).toBe(200)
    expect((await request('/project/' + id, undefined, session)).status).toBe(401)
    const count = replies.length
    await bot.handleUpdate({ update_id: 2, callback_query: {
        id: 'old', from, chat_instance: 'old', data: 'project_' + id,
        message: { chat, date: 1, message_id: 1, text: 'old' }
    } })
    expect(replies.length).toBe(count)
    expect(await container.userService.getTelegramUser({ telegramId: String(chatId) })).toBeNull()
}, 15000)
