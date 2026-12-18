import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { errorSchema } from '@schemas/error'
import { container } from '../../../../containers'
import { invalid } from './entity'

const service = container.categoryBudgets
const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const project = t.Object({ pid: id })
const item = t.Object({ pid: id, id })
const status = t.Union([t.Literal('planned'), t.Literal('active'), t.Literal('finished')])
const amount = t.String({ minLength: 1, maxLength: 100 })
const fields = { categoryId: id, amount, startDate: t.String(), endDate: t.String() }
const metadata = {
    ...fields, id, projectId: id, title: t.String(), parentId: t.Nullable(id), version: id,
    status, finishedAt: t.Nullable(t.String()), asOf: t.String()
}
const card = t.Object({ data: t.Object({
    ...metadata, spent: t.String(), remaining: t.String(), usedPercent: t.String(),
    remainingDays: t.Integer(), dailyRecommendation: t.Nullable(t.String())
}) })
const response = { 200: card, ...errorSchema }
const filters = {
    status: t.Optional(status),
    afterId: t.Optional(t.Integer({ minimum: 0, maximum: 2147483647 })),
    limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 }))
}

function checkKeys(value: unknown, allowed: string[]) {
    if (value && typeof value === 'object' && Object.keys(value).some(key => !allowed.includes(key))) throw invalid()
}

export const CategoryBudgetController = new Elysia({
    prefix: 'project/:pid/category-budgets', detail: { tags: ['Бюджеты категорий'] }
})
    .derive(deriveUser)
    .get('/', ({ params, user, query }) => service.list(params.pid, user, query), {
        params: project, query: t.Object(filters),
        transform: ({ query }) => checkKeys(query, Object.keys(filters)),
        response: { 200: t.Object({ data: t.Array(t.Object(metadata)), nextAfterId: t.Nullable(id) }), ...errorSchema }
    })
    .get('/:id', async ({ params, user }) => ({
        data: await service.get(params.pid, user, params.id)
    }), { params: item, response })
    .post('/', async ({ params, user, body, status }) =>
        status(201, { data: await service.create(params.pid, user, body) }), {
        params: project, body: t.Object(fields),
        transform: ({ body }) => checkKeys(body, Object.keys(fields)),
        response: { 201: card, ...errorSchema }
    })
    .patch('/:id', async ({ params, user, body }) => ({
        data: await service.update(params.pid, user, params.id, body)
    }), {
        params: item, response,
        transform: ({ body }) => checkKeys(body, ['version', 'amount', 'finish']),
        body: t.Object({ version: id, amount: t.Optional(amount), finish: t.Optional(t.Literal(true)) })
    })
