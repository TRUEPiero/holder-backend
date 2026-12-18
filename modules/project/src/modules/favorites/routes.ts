import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { errorSchema } from '@schemas/error'
import { container } from '../../../../containers'
import { schema } from '../transaction/schemas'
import { invalid } from './repository'

const { favorites } = container
const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const version = t.Integer({ minimum: 0, maximum: 2147483647 })
const project = t.Object({ pid: id })
const item = t.Object({ pid: id, fid: id })
const tagIds = t.Array(id, { maxItems: 10, uniqueItems: true })
const description = t.Nullable(t.String({ maxLength: 500 }))
const categoryId = t.Nullable(id)
const amount = t.String({ maxLength: 100 })
const fields = {
    title: t.String(), type: t.Union([t.Literal('income'), t.Literal('expense')]),
    amount, cashboxId: id, description: t.Optional(description),
    categoryId: t.Optional(categoryId), tagIds: t.Optional(tagIds)
}
const card = t.Object({ ...fields, id, version, available: t.Boolean(), description, categoryId, tagIds })
const response = { 200: t.Object({ data: card }), ...errorSchema }
const keyed = { parameters: [{
    in: 'header' as const, name: 'Idempotency-Key', required: true,
    schema: { type: 'string' as const, minLength: 1, maxLength: 128 }
}] }

// Reject unexpected payment fields before Elysia strips them during normalization.
function only(...allowed: string[]) {
    return ({ body }: { body: unknown }) => {
        if (body && typeof body === 'object' && Object.keys(body).some(key => !allowed.includes(key))) throw invalid()
    }
}

export const FavoriteController = new Elysia({ prefix: 'project/:pid/favorites', detail: { tags: ['Избранное'] } })
    .derive(deriveUser)
    .get('/', ({ params, user, query }) => favorites.list(params.pid, user, query), {
        params: project,
        query: t.Object({ limit: t.Optional(t.Integer({ minimum: 1, maximum: 200 })), afterId: t.Optional(id) }),
        response: { 200: t.Object({ data: t.Array(card), nextAfterId: t.Nullable(id) }), ...errorSchema }
    })
    .get('/:fid', async ({ params, user }) => ({
        data: await favorites.get(params.pid, user, params.fid)
    }), { params: item, response })
    .post('/', async ({ params, user, body, headers }) => ({
        data: await favorites.create(params.pid, user, body, headers['idempotency-key'] ?? '')
    }), { params: project, transform: only(...Object.keys(fields)), body: t.Object(fields), response, detail: keyed })
    .patch('/:fid', async ({ params, user, body }) => ({
        data: await favorites.update(params.pid, user, params.fid, body)
    }), {
        params: item, transform: only('version', ...Object.keys(fields)),
        body: t.Object({ ...t.Partial(t.Object(fields)).properties, version }), response
    })
    .post('/:fid/apply', async ({ params, user, body, headers }) => ({
        data: await container.transferService.applyFavorite(params.pid, params.fid, user, body, headers['idempotency-key'] ?? '')
    }), {
        params: item, transform: only('version', 'amount'), body: t.Object({ version, amount: t.Optional(amount) }),
        response: schema.external.response, detail: keyed
    })
    .delete('/:fid', async ({ params, user, query }) => ({
        data: await favorites.remove(params.pid, user, params.fid, query.version)
    }), {
        params: item, query: t.Object({ version }),
        response: { 200: t.Object({ data: t.Object({ id }) }), ...errorSchema }
    })
