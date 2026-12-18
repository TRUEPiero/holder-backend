import { afterAll, expect, spyOn, test } from 'bun:test'
import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { createBot } = await import('../modules/bot/core/bot')
const { dialogStore } = await import('../modules/bot/core/dialogs')
const redis = getRedis()
if (!redis.isOpen) await redis.connect()

type Reply = { text: string, reply_markup?: { inline_keyboard: { text: string, callback_data: string }[][] } }
const replies: Reply[] = []
const alerts: string[] = []
const edits: number[] = []
let sent = 0
let failNext = false
const mock = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(req) {
        if (req.url.endsWith('/answerCallbackQuery')) {
            const answer = await req.json() as { text?: string }
            if (answer.text) alerts.push(answer.text)
        } else {
            if (failNext) {
                failNext = false
                return Response.json({ ok: false, error_code: 400, description: 'test failure' })
            }
            const reply = await req.json() as Reply & { message_id: number }
            if (req.url.endsWith('/editMessageText')) edits.push(reply.message_id)
            else sent++
            replies.push(reply)
        }
        return Response.json({ ok: true, result: true })
    }
})
afterAll(async () => {
    mock.stop(true)
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})

function client() {
    const bot = createBot('123:test', { apiRoot: mock.url.origin })
    bot.botInfo = {
        id: 123, is_bot: true, first_name: 'Holder', username: 'test_bot',
        can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
        can_connect_to_business: false, has_main_web_app: false
    }
    return bot
}

async function fixture() {
    const owner = await db.user.create({ data: {
        email: crypto.randomUUID() + '@example.test', password: 'unused', name: 'Owner'
    } })
    const id = 30000000 + owner.id
    await db.user.update({ where: { id: owner.id }, data: { telegramId: String(id) } })
    const project = await db.project.create({ data: { ownerId: owner.id, title: 'Family' } })
    const box = (title: string) => db.cashbox.create({ data: { title, projectId: project.id } })
    const a = await box('Card')
    const b = await box('Cash')
    const chat = { id, type: 'private' as const, first_name: 'Owner' }
    const from = { id, is_bot: false, first_name: 'Owner' }
    let bot = client()
    let sequence = 0
    const text = (value: string, update = ++sequence, date = Math.floor(Date.now() / 1000)) =>
        bot.handleUpdate({ update_id: update, message: {
            from, chat, date, message_id: update, text: value,
            entities: value === '/start' ? [{ type: 'bot_command', offset: 0, length: 6 }] : []
        } })
    const click = (data: string) => bot.handleUpdate({
        update_id: ++sequence, callback_query: { id: String(sequence), data, from, chat_instance: 'private',
            message: { date: 1, chat, message_id: 1, text: 'preview' } }
    })
    await text('/start')
    const key = 'dialog:' + id + ':' + id
    async function select(projectId = project.id, cashboxId = a.id, locale = 'ru') {
        await dialogStore().write(key, {
            user_id: owner.id, project_id: projectId, cashbox_id: cashboxId, history: [],
            transaction_id: 0, member_id: 0, entityData: {}, ...{ __language_code: locale }
        })
    }
    const rows = () => db.transaction.findMany({ where: { authorId: owner.id } })
    return { text, click, select, rows, a, b, owner, project, from, bot, restart() { bot = client() } }
}

test('Q05 /start and old account buttons escape transfer selection without a payment', async () => {
    const f = await fixture()
    await f.select()
    await db.cashbox.update({ where: { id: f.b.id }, data: { archivedAt: new Date() } })
    async function choose() {
        await f.click('cashbox_transaction_income')
        await f.click('internal_cashbox')
    }
    await choose()
    const before = replies.length
    await f.text('/start')
    expect(replies.length).toBe(before + 1)
    await f.text('100 tea')
    expect(button('Подтвердить')).toContain('qe:')
    await choose()
    expect(last().reply_markup?.inline_keyboard.flat().map(key => key.callback_data)).toEqual(['create_cancel'])
    await f.click('back')
    expect(button('Пополнить')).toBe('cashbox_transaction_income')
    await choose()
    await f.click('cashbox_create')
    expect(last().text).toContain('наименование')
    await f.text('/start')
    await f.text('100 tea')
    expect(button('Подтвердить')).toContain('qe:')
    expect(await f.rows()).toHaveLength(0)
})

test('D03 cancel edits the prompt back to the previous screen without changing the schedule', async () => {
    const f = await fixture()
    await f.select()
    await f.click('daily:' + f.project.id)
    await f.click(button('Подтвердить включение'))
    const read = () => db.dailySubscription.findFirstOrThrow({ where: { userId: f.owner.id } })
    const saved = await read()
    const settings = last().text
    await f.click(button('Изменить время и зону'))
    const cancel = button('Отмена')
    await f.text('25:00 UTC')
    const before = sent
    await f.click(button('Отмена'))
    expect(sent).toBe(before)
    expect(last().text).toBe(settings)
    await f.click(button('Изменить время и зону'))
    await f.click(cancel)
    await f.text('09:30 UTC')
    const preview = last().text
    expect(preview).toContain('09:30 UTC')
    await f.click(button('Изменить время и зону'))
    await f.click(button('Отмена'))
    expect(last().text).toBe(preview)
    expect(await read()).toEqual(saved)
    await f.text('45 кофе')
    expect(button('Подтвердить')).toContain('qe:')
})

test('D01 D03 D08 opt-in, bad input, stale button and loss of membership', async () => {
    const f = await fixture()
    await f.select()
    const read = () => db.dailySubscription.findFirst({ where: { userId: f.owner.id } })
    await f.click('project_' + f.project.id)
    await f.click(button('Сводка'))
    expect(last().text).toContain('Ежедневная сводка')
    expect(last().text).toContain('08:00 UTC')
    const stale = button('Подтвердить включение')
    await f.click(button('Изменить время и зону'))
    await f.text('25:00 Invalid/City')
    expect(await read()).toBeNull()
    await f.text('08:00 Asia/Yekaterinburg')
    expect(last().text).toContain('08:00 Asia/Yekaterinburg')
    const confirm = button('Подтвердить включение')
    await f.click(stale)
    expect(await read()).toBeNull()
    await f.click(confirm)
    expect(await read()).toMatchObject({ enabled: true, zone: 'Asia/Yekaterinburg', revision: 1 })
    const off = button('Отключить')
    const other = await fixture()
    await db.project.update({ where: { id: f.project.id }, data: { ownerId: other.owner.id } })
    await f.click(off)
    expect((await read())?.enabled).toBe(false)
    await f.click(confirm)
    expect((await read())?.enabled).toBe(false)
    await other.select(other.project.id, other.a.id, 'en')
    await other.click('daily:' + other.project.id)
    expect(button('Confirm subscription')).toContain('daily:')
    await other.click(button('Edit time and zone'))
    await other.click(button('Cancel'))
    expect(last().text).toContain('Disabled')
})

test('Q05 commands, group messages and existing money scene keep priority', async () => {
    const f = await fixture()
    expect(replies.length).toBeGreaterThan(0)
    await f.select()
    const before = replies.length
    await f.bot.handleUpdate({ update_id: 100, message: {
        chat: { id: -10, type: 'group', title: 'Group' }, from: f.from, date: 1, message_id: 100, text: '450 coffee'
    } })
    await f.text('/unknown')
    expect(replies.length).toBe(before)
    await f.text('90 tea')
    const old = button('Подтвердить')
    await f.click('cashbox_transaction_expense')
    await f.click(old)
    expect(await f.rows()).toHaveLength(0)
    await f.click('external_cashbox')
    await f.click('next_step')
    await f.text('450 coffee')
    await f.text('12,50')
    const rows = await f.rows()
    expect(rows).toHaveLength(1)
    expect(rows[0].description).toBe('450 coffee')
    expect(rows[0].amount.toFixed()).toBe('12.5')
})

test('Q01 Q02 Q04 exact decimal input, whitespace and limits', async () => {
    const { parseEntry } = await import('../modules/bot/quick-entry/parse')
    expect(parseEntry(' 450   кофе ')).toEqual({ type: 'expense', amount: '450', description: 'кофе' })
    expect(parseEntry('+50000,05 зарплата')).toEqual({ type: 'income', amount: '50000.05', description: 'зарплата' })
    const amount = '9'.repeat(35) + '.' + '1'.repeat(30)
    expect(parseEntry(amount + ' item')).toMatchObject({ amount })
    expect(parseEntry('-5 foo')).toEqual({ type: 'expense', amount: '5', description: 'foo' })
    expect(parseEntry('−5,03 foo')).toEqual(parseEntry('5.03 foo'))
    for (const bad of ['0 foo', '-0 foo', '--5 foo', '+-5 foo', '1e3 foo', '450', '1,2.3 foo', amount + '1 foo', '1' + amount + ' foo', '1 ' + 'x'.repeat(501)])
        expect(parseEntry(bad)).toBe('invalid')
    expect(parseEntry('hello')).toBeUndefined()
})

function last() {
    return replies[replies.length - 1]
}

function button(label: string) {
    const key = last().reply_markup?.inline_keyboard.flat().find(item => item.text === label)
    if (!key) throw Error('Missing button ' + label + ' in ' + JSON.stringify(last()))
    return key.callback_data
}

test('Explicit minus records one expense and shows the updated balance', async () => {
    const f = await fixture()
    await f.select()
    await f.text('-100000 деньги')
    expect(last().text).toBe('Расход 100000\nденьги\nFamily / Card')
    expect(await f.rows()).toHaveLength(0)
    const key = button('Подтвердить')
    await f.click(key)
    expect(last().text).toContain('-100000.00')
    await f.click(key)
    expect(await f.rows()).toHaveLength(1)
    expect(last().text).toContain('-100000.00')
})

test('Quick entry edits one message through selection, confirmation and account navigation', async () => {
    const f = await fixture()
    const initial = sent
    await f.text('+12,50 tea')
    const offset = edits.length
    await f.click(button('Family'))
    await f.click(button('Card'))
    await f.click(button('Сменить счёт'))
    await f.click(button('Cash'))
    await f.click(button('Подтвердить'))
    expect(alerts.at(-1)).toBe('Операция проведена.')
    expect(last().text).toContain('Cash')
    expect(last().text).toContain('12.50')
    expect(button('Пополнить')).toBe('cashbox_transaction_income')
    expect(button('История операций')).toBe('transaction_page_1')
    await f.click(button('Назад'))
    expect(button('Cash')).toBe('cashbox_' + f.b.id)
    expect(edits.slice(offset)).toEqual([1, 1, 1, 1, 1, 1])
    expect(sent).toBe(initial + 1)
})

test('Q03 Q05 Q08 missing context, closed account, unlinked sender', async () => {
    const f = await fixture()
    await f.text('150 coffee')
    expect(last().text).toBe('Выберите проект')
    await f.click(button('Family'))
    expect(last().text).toBe('Выберите счёт')
    await f.click(button('Card'))
    expect(last().text).toContain('Family / Card')
    await db.cashbox.update({ where: { id: f.a.id }, data: { archivedAt: new Date() } })
    await f.text('220 tea')
    expect(last().text).toBe('Выберите счёт')
    expect(button('Cash')).toBeDefined()
    await db.user.update({ where: { id: f.owner.id }, data: { telegramId: null } })
    const before = replies.length
    await f.text('320 food')
    await f.click(button('Cash'))
    expect(replies).toHaveLength(before)
    expect(await f.rows()).toHaveLength(0)
})

test('Q01 Q02 Q06 Q07 preview, revision, restart, duplicate source and cancel', async () => {
    const f = await fixture()
    await f.select()
    await f.text('450 кофе', 100)
    expect(last().text).toBe('Расход 450\nкофе\nFamily / Card')
    const confirm = button('Подтвердить')
    const before = replies.length
    await f.text('450 кофе', 100)
    expect(replies).toHaveLength(before)
    await f.click(button('Отменить'))
    expect(button('Пополнить')).toBe('cashbox_transaction_income')
    await f.click(confirm)
    expect(await f.rows()).toHaveLength(0)
    await f.text('+50000,05 зарплата')
    const old = button('Подтвердить')
    await f.click(button('Сменить счёт'))
    await f.click(button('Cash'))
    expect(last().text).toBe('Доход 50000.05\nзарплата\nFamily / Cash')
    const current = button('Подтвердить')
    f.restart()
    await f.click(old)
    expect(await f.rows()).toHaveLength(0)
    await f.click(current)
    const rows = await f.rows()
    expect(rows).toHaveLength(1)
    expect(rows[0].cashboxId).toBe(f.b.id)
    expect(rows[0].amount.toFixed()).toBe('50000.05')
    await f.text('2 item')
    expect(last().text).toContain('Family / Cash')
})

test('Q06 Q07 T19 isolated draft and absolute expiration', async () => {
    const { createDraft, readDraft, transition } = await import('../modules/bot/quick-entry/store')
    const owner = { senderId: 321, chatId: 321, userId: 321 }
    const selection = { projectId: 1, cashboxId: 2 }
    const entry = { type: 'expense' as const, amount: '3', description: 'test' }
    const now = Math.floor(Date.now() / 1000)
    const draft = await createDraft(owner, selection, entry, now, now - 898)
    if (!draft) throw Error('No draft')
    for (const other of [{ chatId: 2 }, { userId: 2 }, { senderId: 2 }])
        expect(await readDraft({ ...owner, ...other }, draft.id)).toBeNull()
    expect((await transition(owner, draft, selection))?.expiresAt).toBe(now + 2)
    await Bun.sleep(2100)
    expect(await readDraft(owner, draft.id)).toBeNull()
    expect(await createDraft(owner, selection, entry, now, now - 898)).toBeNull()
})

test('Q06 Q09 English preview, concurrent clicks and lost Telegram response', async () => {
    const f = await fixture()
    await f.select(f.project.id, f.a.id, 'en')
    await f.text('12.50 <tea>')
    expect(last().text).toBe('Expense 12.5\n<tea>\nFamily / Card')
    const key = button('Confirm')
    expect(key.length).toBeLessThanOrEqual(64)
    await Promise.all([f.click(key), f.click(key)])
    const events = () => db.balanceEvent.count({ where: { cashboxId: f.a.id } })
    expect(await events()).toBe(1)
    expect(await f.rows()).toHaveLength(1)
    const account = await db.cashbox.findUniqueOrThrow({ where: { id: f.a.id } })
    expect(account.balance.toFixed()).toBe('-12.5')
    await f.text('10 coffee')
    const retry = button('Confirm')
    failNext = true
    await f.click(retry)
    expect(failNext).toBe(false)
    expect(await f.rows()).toHaveLength(2)
    await f.click(retry)
    expect(alerts.at(-1)).toBe('Transaction recorded.')
    expect(last().text).toContain('-22.50')
    expect(await f.rows()).toHaveLength(2)
    expect(await events()).toBe(2)
})

test('Q06 Q07 confirmation and cancellation have one winner', async () => {
    const f = await fixture()
    await f.select()
    await f.text('5 tea')
    const confirm = button('Подтвердить')
    const cancel = button('Отменить')
    const offset = alerts.length
    await Promise.all([f.click(confirm), f.click(cancel)])
    await f.click(confirm)
    const cancelled = alerts.slice(offset).includes('Ввод отменён.')
    expect(await f.rows()).toHaveLength(cancelled ? 0 : 1)
})

test('Q08 foreign context, stolen button and revoked project access', async () => {
    const f = await fixture()
    const other = await fixture()
    await f.select(f.project.id, other.a.id)
    await f.text('3 coffee')
    expect(last().text).toBe('Выберите счёт')
    await f.select()
    await f.text('3 coffee')
    const confirm = button('Подтвердить')
    await other.click(confirm)
    expect(alerts.at(-1)).toContain('устарела')
    await db.project.update({ where: { id: f.project.id }, data: { ownerId: other.owner.id } })
    await f.click(confirm)
    expect(alerts.at(-1)).toContain('Нет доступа')
    expect(await f.rows()).toHaveLength(0)
    expect(await other.rows()).toHaveLength(0)
})

test('Q09 Redis failure before claim and after commit', async () => {
    const f = await fixture()
    await f.select()
    await f.text('7 tea')
    const confirm = button('Подтвердить')
    const failure = spyOn(redis, 'eval').mockRejectedValueOnce(new Error('offline'))
    try {
        await f.click(confirm)
        expect(await f.rows()).toHaveLength(0)
    } finally { failure.mockRestore() }
    const original = redis.eval.bind(redis)
    const lost = spyOn(redis, 'eval').mockImplementationOnce(original).mockRejectedValueOnce(new Error('offline'))
    try {
        await f.click(confirm)
        expect(await f.rows()).toHaveLength(1)
        expect(lost).toHaveBeenCalledTimes(2)
    } finally { lost.mockRestore() }
    await f.click(confirm)
    expect(await f.rows()).toHaveLength(1)
    expect(await db.balanceEvent.count({ where: { cashboxId: f.a.id } })).toBe(1)
})
