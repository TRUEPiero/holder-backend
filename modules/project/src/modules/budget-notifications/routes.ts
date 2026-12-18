import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { AppError } from '@common/errors'
import { errorSchema } from '@schemas/error'
import { container } from '../../../../containers'
import { defaults, type Kind } from './entity'

const service = container.budgetNotifications
const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const version = t.Integer({ minimum: 0, maximum: 2147483647 })
const kind = t.Union([t.Literal('cashbox'), t.Literal('category')])
const params = t.Object({ pid: id, kind, budgetId: id })
const thresholds = t.Array(t.Integer({ minimum: 1, maximum: 100 }), { minItems: 1, maxItems: 10 })
const response = { 200: t.Object({ data: t.Object({ enabled: t.Boolean(), thresholds, version }) }), ...errorSchema }

function target({ pid, kind, budgetId }: { pid: number, kind: Kind, budgetId: number }) {
    return { projectId: pid, kind, budgetId }
}

function only(value: unknown, fields: string[]) {
    if (value && typeof value === 'object' && Object.keys(value).some(key => !fields.includes(key)))
        throw new AppError('VALIDATION_ERROR', 422, 'Unexpected field')
}

export const BudgetNotificationController = new Elysia({
    prefix: 'project/:pid/budget-notifications', detail: { tags: ['Уведомления бюджета'] }
})
    .derive(deriveUser)
    .get('/:kind', ({ params, user, query }) => service.list(params.pid, user, params.kind, query.afterId), {
        params: t.Object({ pid: id, kind }), query: t.Object({ afterId: t.Optional(id) }),
        response: { 200: t.Object({
            data: t.Array(t.Object({ id, title: t.String(), endDate: t.Date() })), nextAfterId: t.Nullable(id)
        }), ...errorSchema }
    })
    .get('/:kind/:budgetId', async ({ params, user }) => ({
        data: await service.get(target(params), user)
    }), { params, response, transform: ({ query }) => only(query, []) })
    .put('/:kind/:budgetId', async ({ params, user, body }) => ({
        data: await service.set(target(params), user, body.version, body.thresholds ?? defaults)
    }), {
        params, response, body: t.Object({ version, thresholds: t.Optional(thresholds) }),
        transform: ({ body, query }) => { only(body, ['version','thresholds']); only(query, []) }
    })
    .delete('/:kind/:budgetId', async ({ params, user, query }) => ({
        data: await service.set(target(params), user, query.version, null)
    }), { params, response, query: t.Object({ version }), transform: ({ query }) => only(query, ['version']) })
