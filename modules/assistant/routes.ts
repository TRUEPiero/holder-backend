import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { errorSchema } from '@schemas/error'
import { container } from '../containers'

const api = container.assistantApi
const integer = t.Integer({ minimum: 1, maximum: 2147483647 })
const revision = t.Integer({ minimum: 0 })
const time = t.String({ pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' })
const date = t.String({ format: 'date' })
const locale = t.Union([t.Literal('ru'), t.Literal('en')])
const money = t.String({ pattern: '^[0-9]{1,35}([.][0-9]{1,30})?$' })
const ids = t.Array(integer, { maxItems: 200, uniqueItems: true })
const project = t.Object({ pid: integer })
const item = t.Object({ pid: integer, id: t.String({ format: 'uuid' }) })
const headers = t.Object({ 'idempotency-key': t.String({ minLength: 1, maxLength: 128 }) })
const personal = t.Object({
    revision, zone: t.Optional(t.String({ maxLength: 80 })), locale: t.Optional(locale),
    quietEnabled: t.Optional(t.Boolean()), quietStart: t.Optional(time), quietEnd: t.Optional(time), hideAmounts: t.Optional(t.Boolean()),
    dailyLimit: t.Optional(t.Integer({ minimum: 0, maximum: 10 }))
})
const settings = t.Object({
    revision, enabled: t.Optional(t.Boolean()), strategy: t.Optional(t.String({ pattern: '^(observe|control|save|accumulate|debt|custom)$' })),
    weeklyEnabled: t.Optional(t.Boolean()), weeklyDay: t.Optional(t.Integer({ minimum: 1, maximum: 7 })),
    weeklyTime: t.Optional(time), excludedCategoryIds: t.Optional(ids),
    urgentTypes: t.Optional(t.Array(t.String({ pattern: '^(A04|A06|D01)$' }), { uniqueItems: true, maxItems: 3 })),
    allowedTopics: t.Optional(t.Array(t.String({ pattern: '^(A0[1-9]|A10|D01)$' }), { uniqueItems: true, maxItems: 11 }))
})
const query = t.Object({
    limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 })), cursor: t.Optional(t.String({ maxLength: 256 })),
    code: t.Optional(t.String({ maxLength: 50 })), categoryId: t.Optional(integer),
    topic: t.Optional(t.String({ maxLength: 50 })), status: t.Optional(t.String({ maxLength: 20 })),
    from: t.Optional(t.String({ format: 'date-time' })), to: t.Optional(t.String({ format: 'date-time' }))
})
const question = t.Object({
    text: t.Optional(t.String({ minLength: 1, maxLength: 256 })), locale: t.Optional(locale),
    intent: t.Optional(t.String({ pattern: '^(spending|growth|savings|target|budget|unusual|habits|progress)$' })),
    categoryId: t.Optional(integer), category: t.Optional(t.String({ maxLength: 128 })),
    months: t.Optional(t.Integer({ minimum: 1, maximum: 12 })),
    period: t.Optional(t.String({ pattern: '^(today|yesterday|week|lastWeek|month|lastMonth)$' })),
    from: t.Optional(date), to: t.Optional(date), monthlyTarget: t.Optional(money)
})
const feedback = t.Object({
    action: t.Union([t.Literal('view'), t.Literal('accept'), t.Literal('snooze'), t.Literal('hide')]),
    version: integer, days: t.Optional(integer), variant: t.Optional(revision)
})
const simulation = t.Object({
    categoryId: t.Optional(integer), targetCount: t.Optional(revision), replacementCost: t.Optional(money),
    monthlyTarget: t.Optional(money), excludedCategoryIds: t.Optional(ids)
})
const response = { 200: t.Object({ data: t.Unknown() }), ...errorSchema }
const accepted = { 202: response[200], ...errorSchema }
const page = { 200: t.Object({ data: t.Array(t.Unknown()), nextCursor: t.Nullable(t.String()) }), ...errorSchema }
const key = (user: { getId(): number }, pid: number) => ({ userId: user.getId(), projectId: pid })
const privateHeaders = { 'cache-control': 'private, no-store' }

export const AssistantUserController = new Elysia({ prefix: '/user/assistant' })
    .headers(privateHeaders)
    .derive(deriveUser)
    .get('/preferences', async ({ user }) => ({ data: await api.user(user.getId()) }), { response })
    .patch('/preferences', async ({ user, body, headers }) => ({
        data: await api.user(user.getId(), body, headers['idempotency-key'])
    }), { body: personal, headers, response })
    .delete('/data', async ({ user, body, headers, status }) =>
        status(202, { data: await api.erase(user.getId(), body, headers['idempotency-key']) }), {
        headers, response: accepted, body: t.Object({
            revision, confirm: t.Literal(true), scope: t.Optional(t.Literal('all')), projectId: t.Optional(integer)
        })
    })

export const AssistantController = new Elysia({ prefix: '/project/:pid/assistant', detail: { tags: ['Assistant'] } })
    .headers(privateHeaders)
    .derive(deriveUser)
    .get('/preferences', async ({ user, params }) => ({
        data: await api.preferences(key(user, params.pid))
    }), { params: project, response })
    .patch('/preferences', async ({ user, params, body, headers }) => ({
        data: await api.preferences(key(user, params.pid), body, headers['idempotency-key'])
    }), { params: project, body: settings, headers, response })
    .post('/analyses', async ({ user, params, headers, status }) =>
        status(202, { data: await api.refresh(key(user, params.pid), headers['idempotency-key']) }),
        { params: project, headers, response: accepted })
    .get('/overview', async ({ user, params }) => ({
        data: await api.overview(key(user, params.pid))
    }), { params: project, response })
    .get('/analyses/:id', async ({ user, params }) => ({
        data: await api.detail(key(user, params.pid), 'analyses', params.id)
    }), { params: item, response })
    .get('/insights', ({ user, params, query }) =>
        api.page(key(user, params.pid), 'insights', query), { params: project, query, response: page })
    .get('/insights/:id', async ({ user, params }) => ({
        data: await api.detail(key(user, params.pid), 'insights', params.id)
    }), { params: item, response })
    .get('/recommendations', ({ user, params, query }) =>
        api.page(key(user, params.pid), 'recommendations', query), { params: project, query, response: page })
    .get('/recommendations/:id', async ({ user, params }) => ({
        data: await api.detail(key(user, params.pid), 'recommendations', params.id)
    }), { params: item, response })
    .get('/recommendations/:id/outcome', async ({ user, params }) => ({
        data: await api.detail(key(user, params.pid), 'outcome', params.id)
    }), { params: item, response })
    .post('/recommendations/:id/feedback', async ({ user, params, body, headers }) => ({
        data: await api.react(key(user, params.pid), params.id, body, headers['idempotency-key'])
    }), { params: item, headers, body: feedback, response })
    .post('/simulations', async ({ user, params, body }) => ({
        data: await api.simulate(key(user, params.pid), body)
    }), { params: project, body: simulation, response })
    .post('/questions', async ({ user, params, body }) => ({
        data: await api.ask(key(user, params.pid), body)
    }), { params: project, body: question, response })
    .get('/reports/weekly', async ({ user, params, query }) => ({
        data: await api.weekly(key(user, params.pid), query.weekStart)
    }), { params: project, query: t.Object({ weekStart: t.Optional(date) }), response })
