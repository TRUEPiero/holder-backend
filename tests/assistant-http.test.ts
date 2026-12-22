import { Prisma } from '@prisma/client'
import { expect, test, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import db from '../src/common/prisma'
import { jwtPlugin } from '../src/plugins/jwt'
import { AccessDeniedError } from '@common/errors'
import { errorHandler } from '../src/plugins/errorHandler'
import { swaggerPlugin } from '../src/plugins/swagger'
import { app as users } from '../modules/user/src/app'
import { app as projects } from '../modules/project/src/app'
import { container } from '../modules/containers'
import { parseQuestion } from '../modules/assistant/questions'

test('eight intents in both languages', () => {
    const pairs = [
        ['Сколько потратили на Хлеб за 6 месяцев?', 'How much did we spend on Хлеб in 6 months?'],
        ['Почему расходы выросли в этом месяце?', 'Why did spending increase this month?'],
        ['На чём можно сэкономить?', 'Where can we save?'],
        ['Как откладывать 30000 в месяц?', 'How to save 30000 per month?'],
        ['Какие бюджеты под риском?', 'Which budgets are at risk?'],
        ['Есть необычные операции?', 'Any unusual payments?'],
        ['В какие дни тратим больше?', 'When do we spend more?'],
        ['Как изменились накопления?', 'How did savings change?']
    ]
    for (const [ru, en] of pairs) {
        expect(parseQuestion(ru).intent).toBeDefined()
        expect(parseQuestion(ru)).toEqual(parseQuestion(en))
    }
    expect(parseQuestion('Что купить на бирже?')).toEqual({})
})

test('assistant endpoints use the current session and project only', async () => {
    const marker = crypto.randomUUID()
    const user = await db.user.create({ data: {
        name: 'Assistant fixture', password: crypto.randomUUID(), email: marker + '@example.test'
    } })
    const api = new Elysia().onError(errorHandler).use(swaggerPlugin).use(jwtPlugin).use(users).use(projects)
    const project = await db.project.create({ data: { title: marker, ownerId: user.id } })
    const key = { userId: user.id, projectId: project.id }
    const root = '/project/' + project.id + '/assistant'
    const token = await api.decorator.jwt.sign({ sub: String(user.id), version: 0 })
    async function request(path: string, method = 'GET', body?: object, status = 200, id = crypto.randomUUID()) {
        const response = await api.handle(new Request('http://localhost' + (path.startsWith('/user') ? path : root + path), {
            method, headers: { cookie: 'access_token=' + token, 'idempotency-key': id,
                ...(body && { 'content-type': 'application/json' }) },
            body: body && JSON.stringify(body)
        }))
        expect(response.status, path).toBe(status)
        return response.json()
    }
    try {
        expect((await api.handle(new Request('http://localhost' + root + '/overview'))).status).toBe(401)
        const spec = await api.handle(new Request('http://localhost/swagger/json'))
        expect(await spec.text()).toContain('/assistant/preferences')
        const unavailable = spyOn(container.assistantApi, 'overview').mockRejectedValueOnce(
            new Prisma.PrismaClientInitializationError('test', '7.8.0'))
        try { await request('/overview', 'GET', undefined, 503) } finally { unavailable.mockRestore() }
        const denied = spyOn(container.assistantApi, 'overview').mockRejectedValueOnce(new AccessDeniedError())
        try { await request('/overview', 'GET', undefined, 403) } finally { denied.mockRestore() }
        const field = (result: unknown, name: string) => {
            if (!result || typeof result !== 'object' || !('data' in result) || !result.data ||
                typeof result.data !== 'object') throw new Error('Expected object')
            const value: unknown = Reflect.get(result.data, name)
            if (typeof value !== 'string') throw new Error('Missing ' + name)
            return value
        }
        await request('/rulesets/catalog')
        await request('/rulesets/active')
        const draft = field(await request('/rulesets/drafts', 'POST'), 'id')
        const path = '/rulesets/drafts/' + draft
        await request(path, 'GET')
        await request(path, 'PATCH', { revision: 1, overrides: { A06: { minSamples: 2 } }, customRules: [] }, 422)
        await request(path, 'PATCH', { revision: 1, overrides: { A01: { growthPercent: 20 } }, customRules: [] })
        const preview = await request(path + '/preview', 'POST', {
            revision: 2, from: '2025-01-01', to: '2025-01-31', zone: 'UTC'
        })
        expect(preview).toMatchObject({ data: { status: 'no_data' } })
        const publish = { revision: 2, previewId: field(preview, 'previewId'), expectedActiveVersion: 0, reason: 'test' }
        await request(path + '/publish', 'POST', publish, 409)
        await request(path + '/publish', 'POST', { ...publish, acknowledgeNoData: true })
        await request('/rulesets/versions')
        await request('/rulesets/versions/1')
        const rollback = field(await request('/rulesets/versions/0/rollback', 'POST'), 'id')
        await request('/rulesets/drafts/' + rollback, 'DELETE', { revision: 1 })
        await request('/user/assistant/preferences')
        await request('/user/assistant/preferences', 'PATCH', { revision: 0, zone: 'Asia/Yekaterinburg' })
        await request('/preferences')
        await request('/analyses', 'POST', undefined, 409)
        const id = crypto.randomUUID()
        const patch = { enabled: true, revision: 0, weeklyEnabled: false, urgentTypes: [] }
        const enabled = await request('/preferences', 'PATCH', patch, 200, id)
        expect(enabled).toMatchObject({ data: { enabled: true, revision: 1 } })
        expect(await request('/preferences', 'PATCH', patch, 200, id)).toEqual(enabled)
        await request('/preferences', 'PATCH', { ...patch, enabled: false }, 409, id)
        await request('/preferences', 'PATCH', { revision: 1, enabled: null }, 422)
        await request('/insights?limit=51', 'GET', undefined, 422)
        const queued = await request('/analyses', 'POST', undefined, 202)
        if (!queued || typeof queued !== 'object' || !('data' in queued) || !queued.data ||
            typeof queued.data !== 'object' || !('runId' in queued.data)) throw new Error('Missing id')
        await request('/analyses/' + queued.data.runId)
        const profile = await db.assistantProjectPreference.findUniqueOrThrow({ where: { userId_projectId: key } })
        await container.assistantRunner.process(profile.id)
        expect(await request('/overview')).toMatchObject({ data: { status: 'ready' } })
        await request('/analyses', 'POST', undefined, 429)
        await request('/reports/weekly')
        await request('/insights')
        await request('/recommendations')
        const runId = String(queued.data.runId)
        await db.financialInsight.createMany({ data: Array.from({ length: 21 }, (_, i) => ({
            runId, code: 'A01', fingerprint: String(i), evidence: {}
        })) })
        const firstPage = await container.assistantApi.page(key, 'insights', {})
        expect(firstPage.data).toHaveLength(20)
        const cursor = firstPage.nextCursor
        if (!cursor) throw new Error('Missing cursor')
        expect((await container.assistantApi.page(key, 'insights', { cursor })).data).toHaveLength(1)
        await request('/insights?code=A02&cursor=' + cursor, 'GET', undefined, 409)
        const insightId = firstPage.data[0].id
        await request('/insights/' + insightId)
        const card = await db.recommendation.create({ data: {
            profileId: profile.id, insightId, topic: 'A01', score: '0.5', fingerprint: marker,
            scoreParts: {}, variants: [], asOf: new Date(), expiresAt: new Date(Date.now() + 60000)
        } })
        await request('/recommendations/' + card.id)
        await request('/recommendations/' + card.id + '/feedback', 'POST', { action: 'accept', version: 1 })
        await request('/recommendations/' + card.id + '/outcome')
        await request('/recommendations/' + marker, 'GET', undefined, 404)
        await request('/questions', 'POST', { text: 'Any unusual payments?' })
        const category = await db.category.create({ data: { projectId: project.id, title: 'Хлеб' } })
        const typed = await request('/questions', 'POST', { text: 'Сколько потратили на Хлеб за 6 месяцев?' })
        expect(await request('/questions', 'POST', { intent: 'spending', months: 6, categoryId: category.id })).toEqual(typed)
        await request('/simulations', 'POST', { monthlyTarget: '10000' })
        await request('/user/assistant/data', 'DELETE', { confirm: true, revision: 1, projectId: project.id }, 202)
        expect(await request('/overview')).toMatchObject({ data: { status: 'disabled' } })
    } finally {
        await db.$transaction(async tx => {
            await tx.assistantCommand.deleteMany({ where: { userId: user.id } })
            await tx.assistantErasure.deleteMany({ where: { userId: user.id } })
            await tx.category.deleteMany({ where: { projectId: project.id, project: { title: marker } } })
            await tx.project.delete({ where: { id: project.id, ownerId: user.id, title: marker } })
            await tx.user.delete({ where: { id: user.id, email: marker + '@example.test' } })
        })
    }
}, 30000)
