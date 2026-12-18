import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { errorSchema } from '@schemas/error'
import { container } from '../../../../containers'
import { invalid } from './service'

const service = container.recurring
const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const project = t.Object({ pid: id })
const item = t.Object({ pid: id, id })
const kind = t.Union([t.Literal('cashbox'), t.Literal('category')])
const frequency = t.Union([t.Literal('week'), t.Literal('month'), t.Literal('quarter'), t.Literal('year')])
const mode = t.Union([t.Literal('calendar'), t.Literal('anchor')])
const nullable = t.Nullable(t.String())
const fields = { kind, sourceBudgetId: id, frequency, mode }
const carry = { carryEnabled: t.Optional(t.Boolean()), carryCap: t.Optional(nullable) }
const create = { ...fields, ...carry }
const edit = { version: id, ...carry, enabled: t.Optional(t.Boolean()), baseAmount: t.Optional(t.String()),
    title: t.Optional(t.Nullable(t.String({ maxLength: 128 }))),
    description: t.Optional(t.Nullable(t.String({ maxLength: 500 }))) }
const notifications = { enabled: t.Boolean(), version: t.Integer({ minimum: 0, maximum: 2147483647 }) }
const limits = { baseAmount: t.String(), carryCap: nullable, carryEnabled: t.Boolean() }
const snapshot = { ...limits, previous: t.String(), spent: t.String(), remaining: t.String(), carry: t.String(), amount: t.String() }
const series = { ...fields, ...limits, id, targetId: id, title: nullable, description: nullable,
    enabled: t.Boolean(), version: id, nextStart: t.Date(), reason: nullable, anchor: t.Date() }
const source = { id, targetId: id, title: t.String(), amount: t.String(), startDate: t.Date(), endDate: t.Date() }
const run = { id, scheduleId: id, periodStart: t.Date(), periodEnd: t.Date(), version: id, calculatedAt: t.Date(),
    sourceBudgetId: t.Nullable(id), cashboxBudgetId: t.Nullable(id), categoryBudgetId: t.Nullable(id),
    reason: nullable, snapshot: t.Object(snapshot) }
const filters = { afterId: t.Optional(id), limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 })) }
const list = <T extends ReturnType<typeof t.Object>>(schema: T) => t.Object({ data: t.Array(schema), nextAfterId: t.Nullable(id) })
const data = <T extends ReturnType<typeof t.Object>>(schema: T) => t.Object({ data: schema })

function check(value: unknown, allowed: object) {
    if (value && typeof value === 'object' && Object.keys(value).some(key => !Object.hasOwn(allowed, key))) throw invalid()
}

export const RecurringController = new Elysia({
    prefix: 'project/:pid/recurring-budgets', detail: { tags: ['Автопродление'] }
})
    .derive(deriveUser)
    .get('/sources', ({ params, user, query }) => service.sources(params.pid, user, query.kind, query), {
        params: project, query: t.Object({ ...filters, kind }),
        transform: ({ query }) => check(query, { ...filters, kind }),
        response: { 200: list(t.Object(source)), ...errorSchema }
    })
    .get('/', ({ params, user, query }) => service.list(params.pid, user, query), {
        params: project, query: t.Object(filters), transform: ({ query }) => check(query, filters),
        response: { 200: list(t.Object(series)), ...errorSchema }
    })
    .get('/:id', async ({ params, user }) => ({ data: await service.get(params.pid, user, params.id) }), {
        params: item, transform: ({ query }) => check(query, {}),
        response: { 200: data(t.Object({ ...series, notifications: t.Object(notifications) })), ...errorSchema }
    })
    .get('/:id/runs', ({ params, user, query }) => service.runs(params.pid, user, params.id, query), {
        params: item, query: t.Object(filters), transform: ({ query }) => check(query, filters),
        response: { 200: list(t.Object(run)), ...errorSchema }
    })
    .post('/preview', async ({ params, user, body }) => ({ data: await service.preview(params.pid, user, body) }), {
        params: project, body: t.Object(create), transform: ({ body }) => check(body, create),
        response: { 200: data(t.Object({ ...snapshot, nextStart: t.Date(), endDate: t.Date() })), ...errorSchema }
    })
    .post('/', async ({ params, user, body, headers, status }) => {
        const row = await service.create(params.pid, user, body, headers['idempotency-key'] ?? '')
        return status(201, { data: row })
    }, {
        params: project, body: t.Object(create), headers: t.Object({ 'idempotency-key': t.String() }),
        transform: ({ body }) => check(body, create), response: { 201: data(t.Object(series)), ...errorSchema }
    })
    .patch('/:id', async ({ params, user, body }) => ({ data: await service.update(params.pid, user, params.id, body) }), {
        params: item, body: t.Object(edit), transform: ({ body }) => check(body, edit),
        response: { 200: data(t.Object(series)), ...errorSchema }
    })
    .put('/:id/my-notifications', async ({ params, user, body }) => ({
        data: await service.consent(params.pid, user, params.id, body.enabled, body.version)
    }), {
        params: item, body: t.Object(notifications), transform: ({ body }) => check(body, notifications),
        response: { 200: data(t.Object(notifications)), ...errorSchema }
    })
