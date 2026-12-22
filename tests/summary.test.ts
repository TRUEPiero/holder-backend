import { test, expect, afterAll, spyOn } from 'bun:test'
import { assertTestTargets } from './guard'
import { Elysia } from 'elysia'
assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { container } = await import('../modules/containers')
const { errorHandler } = await import('../src/plugins/errorHandler')
const { app: users } = await import('../modules/user/src/app')
const { app: projects } = await import('../modules/project/src/app')
const { swaggerPlugin } = await import('../src/plugins/swagger')
const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(users).use(projects)
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(async () => {
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})
const email = crypto.randomUUID() + '@example.test'
const password = 'summary-test'
const owner = await db.user.create({ data: { name: 'Owner', email, password: await Bun.password.hash(password) } })
const user = await container.userService.getById(owner.id)
async function loginAs(email: string) {
    const login = await api.handle(new Request('http://localhost/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password })
    }))
    expect(login.status).toBe(200)
    return login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
}

const cookie = await loginAs(email)
const start = '2025-11-01T00:00:00.000Z'
const end = '2025-11-30T23:59:59.999Z'
const december = new Date('2025-12-01T00:00:00Z')
const period = 'start=' + start + '&end=' + end

function request(id: number, query = period, session = cookie) {
    return api.handle(new Request('http://localhost/project/' + id + '/summary?' + query, {
        headers: { cookie: session }
    }))
}

async function project() {
    return db.project.create({ data: { title: 'Summary', ownerId: owner.id } })
}

async function account(projectId: number, title: string, balance = '0') {
    return db.cashbox.create({ data: { projectId, title, balance, createdAt: new Date(start) } })
}

const transfers = container.transferService

async function external(projectId: number, cashboxId: number, type: 'income' | 'expense',
                        amount: string, date = start, title?: string) {
    const leg = await transfers.transferWithExternal(projectId, cashboxId, {
        type, amount, tag: title ? { title } : undefined
    }, user)
    return db.transaction.update({ where: { id: leg.id }, data: { createdAt: new Date(date) } })
}

test('F12 foreign primary tag is grouped as untagged without disclosing its ID', async () => {
    const { id } = await project()
    const a = await account(id, 'Legacy')
    const foreign = await container.catalog.tag((await project()).id, user, 'private')
    const leg = await external(id, a.id, 'expense', '0.01')
    try {
        await db.transaction.update({ where: { id: leg.id }, data: { tagId: foreign.id } })
        const details = (tag: string) => api.handle(new Request('http://localhost/project/' + id +
            '/summary/expenses?' + period + '&tag=' + tag, { headers: { cookie } }))
        expect((await details(String(foreign.id))).status).toBe(404)
        expect(await (await details('none')).json()).toMatchObject({
            total: '0.01', tagId: null, data: [{ tag: null, canRepeat: false, classification: { tags: [] } }]
        })
        expect(await (await request(id)).json()).toMatchObject({ data: {
            expensesByTag: [{ amount: '0.01', tagId: null }]
        } })
    } finally {
        await db.transaction.update({ where: { id: leg.id }, data: { tagId: null } })
    }
})

test('F12 exact group, closed account, compensation and scoped pages', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    await external(id, a.id, 'income', '900')
    await external(id, a.id, 'expense', '500', end)
    const original = await external(id, b.id, 'expense', '120', '2025-10-31T23:59:59Z')
    const [refund] = await transfers.cancelTransaction(original.id, user, b.id, id)
    await db.transaction.update({ where: { id: refund.id }, data: { createdAt: new Date(start) } })
    await db.cashbox.update({ where: { id: a.id }, data: { archivedAt: december } })
    const get = (suffix: string, session = cookie) => api.handle(new Request(
        'http://localhost/project/' + id + '/summary/expenses?' + period + suffix, { headers: { cookie: session } }))
    const page = await (await get('&tag=none&limit=1')).json() as {nextCursor:string}
    expect(page).toMatchObject({ total: '380', count: 2, data: [{ signedExpense: '500' }] })
    expect(await (await get('&tag=none&cursor=' + page.nextCursor)).json())
        .toMatchObject({ total: '380', data: [{ signedExpense: '-120' }], nextCursor: null })
    expect(await (await get('&tag=none&cashboxIds=' + b.id)).json()).toMatchObject({ total: '-120' })
    expect((await get('&tag=none&cashboxIds=' + b.id + '&cursor=' + page.nextCursor)).status).toBe(422)
    expect((await get('&tag=none', '')).status).toBe(401)
    expect((await get('')).status).toBe(422)
    expect((await get('&tag=2147483647')).status).toBe(404)
    expect(await (await request(id)).json()).toMatchObject({ data: { expensesByTag: [{ amount: '380' }] } })
})

test('S01–S04a November balances survive December closure and respect selection', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    await external(id, a.id, 'income', '100')
    const legs = await transfers.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 30 }, user)
    await db.transaction.updateMany({
        where: { id: { in: legs.map(leg => leg.id) } }, data: { createdAt: new Date(start) }
    })
    await external(id, b.id, 'expense', '10')
    const closed = await db.cashbox.update({ where: { id: b.id }, data: { archivedAt: december } })
    expect(closed.balance.toString()).toBe('20')
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: a.id } })).balance.toString()).toBe('70')
    const response = await request(id)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const cashboxes = [
        { id: a.id, title: 'A', balance: '70' },
        { id: b.id, title: 'B', balance: '20' }
    ]
    expect(await response.json()).toEqual({ data: {
        projectId: id, start, end, balanceAsOf: end, balance: '90', cashboxes,
        income: '100', expense: '10', net: '90', operationCount: 2,
        expensesByTag: [{ tagId: null, title: null, amount: '10' }]
    } })
    expect(await (await request(id, period + '&cashboxIds=' + b.id)).json()).toMatchObject({
        data: { cashboxes: [cashboxes[1]], income: '0', expense: '10', net: '-10', operationCount: 1 }
    })
    await db.cashbox.update({ where: { id: b.id }, data: { archivedAt: new Date(end) } })
    await db.cashbox.create({ data: { projectId: id, title: 'Later', createdAt: december } })
    expect(await (await request(id)).json()).toMatchObject({
        data: { balance: '70', cashboxes: [cashboxes[0]], expense: '10' }
    })
})

test('S03 and S04b empty project and nonzero opening balance', async () => {
    const { id } = await project()
    const empty = await project()
    expect(empty.id).not.toBe(id)
    const a = await account(id, 'Opening', '10000')
    const movement = await external(id, a.id, 'income', '5000', december.toISOString())
    expect(a.balance.toString()).toBe('10000')
    expect(movement.amount.toString()).toBe('5000')
    expect((await db.cashbox.findUniqueOrThrow({ where: { id: a.id } })).balance.toString()).toBe('15000')
    expect(await (await request(empty.id)).json()).toMatchObject({ data: {
        balance: '0', income: '0', expense: '0', net: '0', operationCount: 0, cashboxes: [], expensesByTag: []
    } })
    expect(await (await request(id)).json()).toMatchObject({
        data: { balance: '10000', balanceAsOf: end, income: '0', operationCount: 0 }
    })
})


const { parseSummary } = await import('../modules/project/src/modules/project/summary/contract')
const { SummaryAccess } = await import('../modules/project/src/modules/project/summary/access')
const { SummaryAccessRepository } = await import('../modules/project/src/modules/project/summary/repositories/access')
const access = new SummaryAccess(new SummaryAccessRepository())

test('S09–S11 role changes and mixed account selections', async () => {
    const { id } = await project()
    const own = await account(id, 'Own')
    const foreign = await account((await project()).id, 'Foreign')
    const row = await db.user.create({ data: {
        name: 'Member', password: owner.password, email: crypto.randomUUID() + '@example.test'
    } })
    const actor = await container.userService.getById(row.id)
    const filter = parseSummary(String(id), { start, end })
    const session = await loginAs(row.email)
    const check = () => container.projectSummaryService.get(actor, filter)
    await access.authorize(db, user, filter)
    await expect(check()).rejects.toThrow('ACCESS_DENIED')
    const role = await db.memberRole.create({ data: { name: crypto.randomUUID() } })
    const member = await db.projectMember.create({ data: { projectId: id, roleId: role.id, userId: row.id } })
    const grants = []
    for (const entity of ['project', 'cashbox', 'transaction'] as const) {
        const key = { entity, setting: 'read' as const }
        const permission = await db.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        grants.push({ roleId: role.id, permissionId: permission.id })
    }
    await db.rolePermissions.createMany({ data: grants })
    expect(await check()).toEqual(await container.projectSummaryService.get(user, filter))
    for (const grant of grants) {
        await db.rolePermissions.deleteMany({ where: grant })
        await expect(check()).rejects.toThrow('ACCESS_DENIED')
        await db.rolePermissions.create({ data: grant })
    }
    for (const name of ['viewer', 'editor']) {
        const standard = await db.memberRole.upsert({ where: { name }, create: { name }, update: {} })
        await db.rolePermissions.createMany({
            data: grants.map(grant => ({ ...grant, roleId: standard.id })), skipDuplicates: true
        })
        await db.projectMember.update({ where: { id: member.id }, data: { roleId: standard.id } })
        const response = await request(id, period, session)
        expect(await response.json()).toEqual({ data: await check() })
        expect(await (await analytics(id, period, session)).json()).toEqual(await (await analytics(id)).json())
    }
    await db.user.update({ where: { id: row.id }, data: { telegramId: String(85000000 + row.id) } })
    await container.operationAlerts.settings(row.id, id, { version: 0, enabled: true })
    await external(id, own.id, 'expense', '1')
    const delivery = await db.operationDelivery.findFirstOrThrow({ where: { subscription: { projectId: id } } })
    await db.projectMember.update({ where: { id: member.id }, data: { isDeleted: true } })
    await container.operationWorker.deliver(delivery.id, async () => { throw Error('revoked') })
    expect(await db.operationDelivery.findUnique({ where: { id: delivery.id } })).toMatchObject({ status: 'skipped' })
    const denied = await api.handle(new Request('http://localhost/project/' + id + '/summary/expenses?' + period + '&tag=none',
        { headers: { cookie: session } }))
    expect(denied.status).toBe(403)
    expect((await request(id, period, session)).status).toBe(403)
    expect((await analytics(id, period, session)).status).toBe(403)
    await expect(container.financialAnalytics.get(actor, parseAnalytics(String(id), { start, end })))
        .rejects.toThrow('ACCESS_DENIED')
    expect((await request(id, period + '&includeClassification=true', session)).status).toBe(403)
    await expect(check()).rejects.toThrow('ACCESS_DENIED')
    for (const other of [foreign.id, 2147483647]) {
        expect((await analytics(id, period + '&cashboxIds=' + own.id + ',' + other)).status).toBe(404)
        const response = await request(id, period + '&cashboxIds=' + own.id + ',' + other)
        expect(response.status).toBe(404)
        expect(await response.json()).toMatchObject({ code: 'CASHBOX_NOT_FOUND' })
        await expect(access.authorize(db, user, { ...filter, cashboxIds: [own.id, other] }))
            .rejects.toThrow('CASHBOX_NOT_FOUND')
    }
    await db.project.update({ where: { id }, data: { archivedAt: new Date() } })
    expect((await request(id)).status).toBe(404)
    await expect(access.authorize(db, user, filter)).rejects.toThrow('PROJECT_NOT_FOUND')
})


test('S04b reconstruct historical balances on a copy with later movements', async () => {
    const { balancesAtEnd } = await import('../modules/project/src/modules/project/summary/repository')
    const { id } = await project()
    const a = await account(id, 'A', '10000')
    const b = await account(id, 'B')
    const snapshot = () => balancesAtEnd(db, parseSummary(String(id), { start, end }))
    const before = await snapshot()
    expect(before.balance).toBe('10000')
    await external(id, a.id, 'income', '5000', december.toISOString())
    const [expense] = await transfers.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 70 }, user)
    expect(await snapshot()).toEqual(before)
    await transfers.cancelTransaction(expense.id, user, a.id, id)
    expect(await snapshot()).toEqual(before)
})


test('S05–S08 exact groups, inclusive dates and reversal of one external expense', async () => {
    const { turnover, balancesAtEnd } = await import('../modules/project/src/modules/project/summary/repository')
    const { id } = await project()
    const a = await account(id, 'A')
    const other = await project()
    const b = await account(other.id, 'Foreign')
    await external(other.id, b.id, 'expense', '100', start, 'Food')
    const original = await external(id, a.id, 'expense', '0.1', start, 'Food')
    await external(id, a.id, 'expense', '0.2', end)
    await external(id, a.id, 'expense', '1', december.toISOString())
    const [refund] = await transfers.cancelTransaction(original.id, user, a.id, id)
    const later = new Date(december.getTime() + 1)
    await db.transaction.update({ where: { id: refund.id }, data: { createdAt: later } })
    const filter = parseSummary(String(id), { start, end })
    expect((await balancesAtEnd(db, filter)).balance).toBe('-0.3')
    expect(await turnover(db, filter)).toEqual({
        income: '0', expense: '0.3', net: '-0.3', operationCount: 2,
        expensesByTag: [
            { tagId: original.tagId, title: 'Food', amount: '0.1' },
            { tagId: null, title: null, amount: '0.2' }
        ]
    })
    expect(await turnover(db, { ...filter, start: later, end: later })).toMatchObject({
        expense: '-0.1', income: '0', net: '0.1', operationCount: 1
    })
    const both = await turnover(db, { ...filter, end: later })
    expect(both.expensesByTag[0].amount).toBe('0')
    expect(both.operationCount).toBe(4)
    const instant = (date: string) => request(id, 'start=' + date + '&end=' + date)
    expect(await (await instant(start)).json()).toMatchObject({ data: { expense: '0.1', operationCount: 1 } })
    expect(await (await instant(later.toISOString())).json()).toMatchObject({ data: { expense: '-0.1' } })
})

test('S05 aggregate retains 30 fractional digits beyond one column limit', async () => {
    const { turnover } = await import('../modules/project/src/modules/project/summary/repository')
    const { id } = await project()
    const amount = '5' + '0'.repeat(34) + '.' + '0'.repeat(29) + '1'
    for (const title of ['A', 'B']) {
        const box = await account(id, title)
        await external(id, box.id, 'income', amount)
    }
    const result = await turnover(db, parseSummary(String(id), { start, end }))
    expect(result.net).toBe('1' + '0'.repeat(35) + '.' + '0'.repeat(29) + '2')
})


test('S07/S10 invalid filters, session and outsider', async () => {
    const { id } = await project()
    const foreign = await db.user.create({ data: {
        name: 'Foreign', password: 'unused', email: crypto.randomUUID() + '@example.test'
    } })
    const privateProject = await db.project.create({ data: { title: 'Private', ownerId: foreign.id } })
    expect((await request(id, period, '')).status).toBe(401)
    expect((await request(privateProject.id)).status).toBe(403)
    expect((await request(0)).status).toBe(422)
    for (const invalid of ['', 'start=' + start, 'start=' + end + '&end=' + start,
        period + '&cashboxIds=', period + '&cashboxIds=1,1', period + '&cashboxIds=0']) {
        const response = await request(id, invalid)
        expect(response.status).toBe(422)
        expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
    }
})

test('S09 verified Telegram identity and HTTP share the same summary', async () => {
    const link = await api.handle(new Request('http://localhost/user/telegram/link', {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}'
    }))
    const { data } = await link.json() as { data: { token: string } }
    const telegramId = String(7000000 + owner.id)
    await container.userService.bindTelegram(data.token, telegramId)
    const actor = await container.userService.getTelegramUser({ telegramId })
    if (!actor) throw Error('Expected linked user')
    const { id } = await project()
    const a = await account(id, 'A')
    await external(id, a.id, 'income', '25')
    const summary = await container.projectSummaryService.get(actor, parseSummary(String(id), { start, end }))
    const report = await container.financialAnalytics.get(actor, parseAnalytics(String(id), { start, end }))
    expect(await (await analytics(id)).json()).toEqual({ data: report })
    expect(await (await request(id)).json()).toEqual({ data: summary })
})


const repository = await import('../modules/project/src/modules/project/summary/repository')

test('S12 cancellation commits between balance and turnover reads', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const leg = await external(id, a.id, 'expense', '10')
    const read = async () => (await request(id)).json()
    const before = await read()
    const original = repository.turnover
    const hook = spyOn(repository, 'turnover').mockImplementationOnce(async (tx, filter) => {
        const [refund] = await transfers.cancelTransaction(leg.id, user, a.id, id)
        await db.transaction.update({ where: { id: refund.id }, data: { createdAt: new Date(end) } })
        return original(tx, filter)
    })
    try {
        expect(await read()).toEqual(before)
        expect(hook).toHaveBeenCalledTimes(1)
    } finally {
        hook.mockRestore()
    }

    const counts = () => Promise.all([
        db.transaction.count(), db.balanceEvent.count(), db.ledgerRequest.count(), db.jobRun.count()
    ])
    const baseline = await counts()
    const after = await read()
    expect(after).toMatchObject({ data: { balance: '0', expense: '0', operationCount: 2 } })
    expect(await read()).toEqual(after)
    expect(await counts()).toEqual(baseline)
})

test('S13 repository failure never returns partial data', async () => {
    const { id } = await project()
    const hook = spyOn(repository, 'turnover').mockRejectedValueOnce(new Error('test read failure'))
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
        const response = await request(id)
        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ code: 'INTERNAL_ERROR', description: 'Unexpected error' })
    } finally {
        hook.mockRestore()
        log.mockRestore()
    }
})

test('Swagger describes the summary and its errors', async () => {
    const response = await api.handle(new Request('http://localhost/swagger/json'))
    const doc = await response.json() as { paths: Record<string, { get: { responses: object } }> }
    for (const suffix of ['daily-summary', 'operation-notifications', 'summary/expenses']) {
        const item = doc.paths['/project/{pid}/' + suffix]
        expect(item.get).toBeDefined()
        if (suffix !== 'summary/expenses') expect(item).toHaveProperty('put')
    }
    const route = doc.paths['/project/{pid}/summary']
    expect(Object.keys(route.get.responses)).toEqual(expect.arrayContaining(['200','401','403','404','422','500']))
    expect(JSON.stringify(route)).toContain('balanceAsOf')
})


test('S02/S06 internal reversals stay internal even when one side is selected', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    const [leg] = await transfers.transferMoneyBetweenCashbox(id, a.id, { to: b.id, amount: 25 }, user)
    await transfers.cancelTransaction(leg.id, user, a.id, id)
    const income = await external(id, a.id, 'income', '42')
    await transfers.cancelTransaction(income.id, user, a.id, id)
    await db.transaction.updateMany({
        where: { cashboxId: { in: [a.id, b.id] } },
        data: { createdAt: new Date(end) }
    })
    for (const box of [a, b]) {
        const response = await request(id, period + '&cashboxIds=' + box.id)
        expect(await response.json()).toMatchObject({ data: {
            balance: '0', income: '0', expense: '0', net: '0',
            operationCount: box.id === a.id ? 2 : 0, expensesByTag: []
        } })
    }
})

test('S05 standalone untagged expenses keep exact totals at both boundaries', async () => {
    const { id } = await project()
    const box = await account(id, 'Legacy', '-1.3')
    await db.transaction.createMany({ data: [
        { amount: '0.10', createdAt: new Date(start) },
        { amount: '0.20', createdAt: new Date(end) },
        { amount: '1', createdAt: december }
    ].map(row => ({ ...row, type: 'expense' as const, cashboxId: box.id, authorId: owner.id })) })
    expect(await (await request(id)).json()).toMatchObject({ data: {
        balance: '-0.3', expense: '0.3', operationCount: 2,
        expensesByTag: [{ tagId: null, title: null, amount: '0.3' }]
    } })
})

const expanded = period + '&includeClassification=true'

test('C14 C16 C18 independent groups, edits and signed reversals', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    const catalog = container.catalog
    const parent = await catalog.create(id, user, { title: 'Home' })
    const child = await catalog.create(id, user, { title: 'Food', parentId: parent.id })
    const first = await catalog.tag(id, user, 'Family')
    const second = await catalog.tag(id, user, 'Trip')
    async function debit(amount: string, categoryId: number, tagIds: number[]) {
        const leg = await transfers.transferWithExternal(id, a.id, { type: 'expense', amount, categoryId, tagIds }, user)
        return db.transaction.update({ where: { id: leg.id }, data: { createdAt: new Date(start) } })
    }
    const leg = await debit('100', child.id, [first.id, second.id])
    await debit('20', parent.id, [second.id])
    await external(id, a.id, 'income', '10')
    const pair = await transfers.transferMoneyBetweenCashbox(id, a.id, { amount: 30, to: b.id }, user)
    await db.transaction.updateMany({ where: { id: { in: pair.map(row => row.id) } }, data: { createdAt: new Date(end) } })
    const read = async () => (await request(id, expanded)).json()
    const before = await read()
    expect(before).toMatchObject({ data: {
        expense: '120', operationCount: 3,
        expensesByCategory: [{ categoryId: parent.id, amount: '20' }, { categoryId: child.id, parentId: parent.id, amount: '100' }],
        expensesByTag: [{ tagId: first.id, amount: '100' }, { tagId: second.id, amount: '20' }],
        expensesByAllTags: [{ tagId: first.id, amount: '100' }, { tagId: second.id, amount: '120' }]
    } })
    const details = async (tag: number) => (await api.handle(new Request(
        'http://localhost/project/' + id + '/summary/expenses?' + period + '&tag=' + tag, { headers: { cookie } }
    ))).json()
    expect(await details(first.id)).toMatchObject({ total: '100' })
    expect(await details(second.id)).toMatchObject({ total: '20' })
    const old = await (await request(id)).json()
    expect(JSON.stringify(old)).not.toContain('expensesByAllTags')
    expect(await (await request(id, period + '&includeClassification=false')).json()).toEqual(old)
    const original = repository.turnover
    const hook = spyOn(repository, 'turnover').mockImplementationOnce(async (tx, filter) => {
        await transfers.classify(id, a.id, leg.id, user, {
            version: 0, categoryId: parent.id, tagIds: [second.id, first.id]
        })
        return original(tx, filter)
    })
    try {
        expect(await read()).toEqual(before)
        expect(hook).toHaveBeenCalledTimes(1)
    } finally { hook.mockRestore() }
    expect(await read()).toMatchObject({ data: {
        expensesByCategory: [{ categoryId: parent.id, amount: '120' }],
        expensesByTag: [{ tagId: second.id, amount: '120' }]
    } })
    expect(await details(first.id)).toMatchObject({ total: '0', count: 0, data: [] })
    expect(await details(second.id)).toMatchObject({ total: '120' })
    for (const category of [child, parent]) await catalog.update(id, category.id, user, { archived: true })
    const [refund] = await transfers.cancelTransaction(leg.id, user, a.id, id)
    await db.transaction.update({ where: { id: refund.id }, data: { createdAt: december } })
    await container.cashboxService.delete(a.id, user, id)
    const next = 'start=' + december.toISOString() + '&end=' + december.toISOString() + '&includeClassification=true'
    expect(await (await request(id, next)).json()).toMatchObject({ data: {
        expensesByCategory: [{ categoryId: parent.id, amount: '-100' }],
        expensesByAllTags: [{ amount: '-100' }, { amount: '-100' }]
    } })
})

test('C15 C17 precise unclassified boundary and invalid access', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    const query = expanded + '&cashboxIds=' + a.id
    expect(await (await request(id, query)).json()).toMatchObject({ data: {
        expensesByCategory: [], expensesByAllTags: []
    } })
    await external(id, a.id, 'expense', '0.1')
    await external(id, a.id, 'expense', '0.200000000000000000000000000001', end)
    await external(id, b.id, 'expense', '5')
    const amount = '0.300000000000000000000000000001'
    expect(await (await request(id, query)).json()).toMatchObject({ data: {
        expensesByCategory: [{ categoryId: null, amount }], expensesByAllTags: [{ tagId: null, amount }]
    } })
    expect((await request(id, query, '')).status).toBe(401)
    expect((await request(id, period + '&includeClassification=yes')).status).toBe(422)
})

test('C18 many distinct tag sets use bounded batches', async () => {
    const { id: projectId } = await project()
    const box = await account(projectId, 'Batch', '-1001')
    const tags = await db.transactionTag.createManyAndReturn({
        data: Array.from({ length: 1002 }, (_, index) => ({ projectId, title: 'Tag ' + index }))
    })
    const [main, ...extra] = tags
    const sets = await db.tagSet.createManyAndReturn({
        data: extra.map(tag => ({ projectId, key: String(tag.id) }))
    })
    await db.tagSetMember.createMany({
        data: sets.map(set => ({ projectId, setId: set.id, tagId: Number(set.key) }))
    })
    await db.transaction.createMany({
        data: sets.map(set => ({
            cashboxId: box.id, authorId: owner.id, type: 'expense' as const, amount: '1',
            tagId: main.id, extraTagSetId: set.id, createdAt: new Date(start)
        }))
    })
    const filter = parseSummary(String(projectId), { start, end, includeClassification: 'true' })
    const result = await db.$transaction(tx => repository.turnover(tx, filter), { isolationLevel: 'RepeatableRead' })
    expect(result.expensesByAllTags?.filter(group => group.amount === '1')).toHaveLength(1001)
    expect(result.expense).toBe('1001')
    expect(result.expensesByAllTags).toHaveLength(1002)
    expect(result.expensesByAllTags?.find(group => group.tagId === main.id)?.amount).toBe('1001')
})

const { parseAnalytics } = await import('../modules/project/src/modules/project/analytics/contract')
const analyticsRepository = await import('../modules/project/src/modules/project/analytics/repository')

test('F05 F11 external totals match summary after reversals, transfers and closure', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const b = await account(id, 'B')
    const house = await container.catalog.create(id, user, { title: 'Home' })
    const child = await container.catalog.create(id, user, { title: 'Repair', parentId: house.id })
    const tagIds = []
    for (const name of ['Family', 'Trip']) tagIds.push((await container.catalog.tag(id, user, name)).id)
    const old = await transfers.transferWithExternal(id, a.id, {
        type: 'expense', amount: '10', categoryId: child.id, tagIds
    }, user)
    await container.catalog.update(id, child.id, user, { archived: true })
    await transfers.cancelTransaction(old.id, user, a.id, id)
    await db.transaction.updateMany({ where: { cashboxId: a.id }, data: { createdAt: new Date(start) } })
    await db.transaction.update({ where: { id: old.id }, data: { createdAt: new Date('2025-10-31T12:00Z') } })
    const range = parseAnalytics(String(id), { start, end: '2025-11-02T23:59:59.999Z' })
    const read = () => db.$transaction(tx => analyticsRepository.spending(tx, range))
    const refundReport = await analytics(id, 'start=' + start + '&end=' + range.end.toISOString())
    expect(await refundReport.json()).toMatchObject({ data: {
        comparison: { categories: [{ categoryId: child.id, delta: '-20', changePercent: '-200' }] },
        metrics: { averageCheck: null, dailyExpense: '-5', savingsRatePercent: null }
    } })
    expect((await read()).comparison.categories).toMatchObject([
        { categoryId: child.id, parentId: house.id, delta: '-20', changePercent: '-200' }
    ])
    await external(id, b.id, 'income', '200')
    const income = await external(id, b.id, 'income', '90')
    const purchase = await external(id, b.id, 'expense', '40')
    await external(id, b.id, 'expense', '60')
    for (const leg of [income, purchase]) await transfers.cancelTransaction(leg.id, user, b.id, id)
    await transfers.transferMoneyBetweenCashbox(id, b.id, { amount: '5', to: a.id }, user)
    await db.transaction.updateMany({ where: { cashboxId: b.id }, data: { createdAt: new Date(start) } })
    await container.cashboxService.delete(b.id, user, id)
    const selected = { ...range, cashboxIds: [b.id] }
    const result = await db.$transaction(tx => analyticsRepository.spending(tx, selected))
    const query = 'start=' + start + '&end=' + selected.end.toISOString() + '&cashboxIds=' + b.id
    expect(await (await analytics(id, query)).json()).toMatchObject({ data: result })
    const summary = await container.projectSummaryService.get(user, selected)
    expect(result.comparison.expense.current).toBe(summary.expense)
    expect(result.metrics).toEqual({ averageCheck: '50', dailyExpense: '30', savingsRatePercent: '70' })
})

test('F07–F10 every daily point matches I01 across opening, closure and reversal', async () => {
    const { id } = await project()
    const range = parseAnalytics(String(id), { start, end: '2025-11-04T12:00:00Z' })
    const read = (cashboxIds?: number[]) =>
        db.$transaction(tx => analyticsRepository.dailyBalances(tx, { ...range, cashboxIds }))
    expect((await read()).map(row => row.balance)).toEqual(['0', '0', '0', '0'])
    const a = await account(id, 'A', '100')
    const b = await account(id, 'B')
    await db.cashbox.create({ data: {
        projectId: id, title: 'Temporary', balance: '40', createdAt: range.points[1], archivedAt: range.points[2]
    } })
    const pair = await transfers.transferMoneyBetweenCashbox(id, a.id, { amount: 30, to: b.id }, user)
    const refund = await transfers.cancelTransaction(pair[0].id, user, a.id, id)
    for (const [index, legs] of [pair, refund].entries()) {
        await db.transaction.updateMany({
            where: { id: { in: legs.map(leg => leg.id) } }, data: { createdAt: range.points[index] }
        })
    }
    await external(id, a.id, 'expense', '30', range.end.toISOString())
    await external(id, a.id, 'expense', '20', '2025-11-04T12:01:00Z')
    const all = await read()
    const query = 'start=' + start + '&end=' + range.end.toISOString()
    const selected = await analytics(id, query + '&cashboxIds=' + a.id)
    expect(await selected.json()).toMatchObject({ data: { dailyBalances: await read([a.id]) } })
    expect(await (await analytics(id, query)).json()).toMatchObject({ data: { dailyBalances: all } })
    expect(all.map(row => row.balance)).toEqual(['100', '140', '100', '70'])
    expect((await read([a.id])).map(row => row.balance)).toEqual(['70', '100', '100', '70'])
    for (const row of all) {
        const summary = await container.projectSummaryService.get(user, { ...range, end: new Date(row.asOf) })
        expect(row.balance).toBe(summary.balance)
        expect(row.cashboxes).toEqual(summary.cashboxes)
    }
})

function analytics(id: number, query = period, session = cookie) {
    return api.handle(new Request('http://localhost/project/' + id + '/analytics?' + query, {
        headers: { cookie: session }
    }))
}

test('F01–F04 F10 F12–F15 HTTP contract, comparison and invalid filters', async () => {
    const { id } = await project()
    const instant = 'start=' + start + '&end=' + start
    const response = await analytics(id, instant)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const previous = '2025-10-31T23:59:59.999Z'
    expect(await response.json()).toEqual({ data: {
        projectId: id, start, end: start,
        comparison: {
            start: previous, end: previous, categories: [],
            expense: { current: '0', previous: '0', delta: '0', changePercent: null }
        },
        dailyBalances: [{ date: '2025-11-01', asOf: start, balance: '0', cashboxes: [] }],
        metrics: { averageCheck: null, dailyExpense: '0', savingsRatePercent: null }
    } })
    const a = await account(id, 'A')
    await external(id, a.id, 'income', '2')
    await external(id, a.id, 'expense', '3.125')
    const manual = instant + '&compareStart=2025-10-26T00:00:00Z&compareEnd=' + start
    expect(await (await analytics(id, manual)).json()).toMatchObject({ data: {
        comparison: { expense: { current: '3.125', previous: '3.125', delta: '0', changePercent: '0' } },
        metrics: { averageCheck: '3.13', dailyExpense: '3.13', savingsRatePercent: '-56.25' }
    } })
    for (const bad of ['', instant + '&compareEnd=' + start, instant + '&cashboxIds=1,1',
        'start=2024-01-01T00:00:00Z&end=2025-01-01T00:00:00Z'])
        expect((await analytics(id, bad)).status).toBe(422)
    expect((await analytics(id, period, '')).status).toBe(401)
    const docs = await api.handle(new Request('http://localhost/swagger/json'))
    const schema = await docs.json() as { paths: Record<string, unknown> }
    const route = JSON.stringify(schema.paths['/project/{pid}/analytics'])
    for (const field of ['compareStart', 'compareEnd', 'comparison', 'dailyBalances', 'metrics'])
        expect(route).toContain(field)
})

test('F16 F17 one snapshot, safe repeat and no partial report', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    await external(id, a.id, 'income', '200')
    const read = async () => (await analytics(id)).json()
    const before = await read()
    const original = analyticsRepository.dailyBalances
    const hook = spyOn(analyticsRepository, 'dailyBalances').mockImplementationOnce(async (tx, filter) => {
        await external(id, a.id, 'expense', '50')
        return original(tx, filter)
    })
    try {
        expect(await read()).toEqual(before)
        expect(hook).toHaveBeenCalledTimes(1)
    } finally { hook.mockRestore() }
    const counts = () => Promise.all([
        db.transaction.count(), db.balanceEvent.count(), db.ledgerRequest.count(), db.jobRun.count(),
        db.cashbox.findUniqueOrThrow({ where: { id: a.id }, select: { balance: true } })
    ])
    const baseline = await counts()
    const after = await read()
    expect(after).toMatchObject({ data: {
        comparison: { expense: { current: '50' } }, metrics: { savingsRatePercent: '75' }
    } })
    expect(await read()).toEqual(after)
    const failure = spyOn(analyticsRepository, 'dailyBalances').mockRejectedValueOnce(new Error('test read failure'))
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
        const response = await analytics(id)
        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ code: 'INTERNAL_ERROR', description: 'Unexpected error' })
    } finally {
        failure.mockRestore()
        log.mockRestore()
    }
    expect(await counts()).toEqual(baseline)
})

test('F04 F06 F16 category changes affect only subsequent reports', async () => {
    const { id } = await project()
    const a = await account(id, 'A')
    const food = await container.catalog.create(id, user, { title: 'Food' })
    const trip = await container.catalog.create(id, user, { title: 'Trip' })
    const previous = '2025-10-31T12:00:00Z'
    const old = await external(id, a.id, 'expense', '80', previous)
    await external(id, a.id, 'expense', '20', previous)
    const current = await external(id, a.id, 'expense', '100')
    const recent = await external(id, a.id, 'expense', '30')
    const assign = (tid: number, categoryId: number, version = 0) =>
        transfers.classify(id, a.id, tid, user, { version, categoryId })
    await assign(old.id, food.id)
    await assign(current.id, food.id)
    await assign(recent.id, trip.id)
    const original = analyticsRepository.spending
    const hook = spyOn(analyticsRepository, 'spending').mockImplementationOnce(async (tx, filter) => {
        await assign(current.id, trip.id, 1)
        return original(tx, filter)
    })
    try {
        expect(await (await analytics(id)).json()).toMatchObject({ data: { comparison: {
            expense: { delta: '30', changePercent: '30' },
            categories: [
                { categoryId: food.id, delta: '20', changePercent: '25' },
                { categoryId: trip.id, delta: '30', changePercent: null },
                { categoryId: null, delta: '-20', changePercent: '-100' }
            ]
        } } })
    } finally { hook.mockRestore() }
    expect(await (await analytics(id)).json()).toMatchObject({ data: { comparison: {
        categories: [{ current: '0' }, { current: '130' }, { current: '0' }]
    } } })
    const earlier = await external(id, a.id, 'expense', '30', '2025-09-30T12:00:00Z')
    const [refund] = await transfers.cancelTransaction(earlier.id, user, a.id, id)
    await db.transaction.update({ where: { id: refund.id }, data: { createdAt: new Date('2025-10-30T12:00:00Z') } })
    const manual = period + '&compareStart=2025-10-30T00:00:00Z&compareEnd=2025-10-30T23:59:59Z'
    expect(await (await analytics(id, manual)).json()).toMatchObject({ data: {
        comparison: { expense: { previous: '-30', current: '130', delta: '160', changePercent: null } }
    } })
})
