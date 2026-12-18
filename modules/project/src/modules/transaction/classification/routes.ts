import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { errorSchema } from '@schemas/error'
import { container } from '../../../../../containers'

const { catalog } = container
export const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const params = t.Object({ pid: id })
const query = t.Object({
    limit: t.Optional(t.Integer({ minimum: 1, maximum: 200 })),
    afterId: t.Optional(id)
})
const title = t.String()
const tag = t.Object({ id, title })
const category = t.Object({ id, title, parentId: t.Nullable(id), archived: t.Boolean() })
const nextAfterId = t.Nullable(id)
const categoryResponse = { 200: t.Object({ data: category }), ...errorSchema }

export const CatalogController = new Elysia({ prefix: 'project/:pid' })
    .derive(deriveUser)
    .get('/categories', ({ params, user, query }) => catalog.categories(params.pid, user, query), {
        params, query,
        response: { 200: t.Object({ data: t.Array(category), nextAfterId }), ...errorSchema }
    })
    .post('/categories', async ({ params, user, body }) => ({
        data: await catalog.create(params.pid, user, body)
    }), {
        params, body: t.Object({ title, parentId: t.Optional(t.Nullable(id)) }),
        response: categoryResponse
    })
    .patch('/categories/:id', async ({ params, user, body }) => ({
        data: await catalog.update(params.pid, params.id, user, body)
    }), {
        params: t.Object({ pid: id, id }),
        body: t.Object({ title: t.Optional(title), archived: t.Optional(t.Literal(true)) }),
        response: categoryResponse
    })
    .get('/tags', ({ params, user, query }) => catalog.tags(params.pid, user, query), {
        params, query,
        response: { 200: t.Object({ data: t.Array(tag), nextAfterId }), ...errorSchema }
    })
    .post('/tags', async ({ params, user, body }) => ({
        data: await catalog.tag(params.pid, user, body.title)
    }), {
        params, body: t.Object({ title }), response: { 200: t.Object({ data: tag }), ...errorSchema }
    })
