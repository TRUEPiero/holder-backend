import { Elysia, t } from 'elysia'
import { deriveUser } from '@plugins/deriveUser'
import { container } from '../containers'
import { errorSchema } from '@schemas/error'

const rules = container.assistantRules
const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const project = t.Object({ pid: id })
const draft = t.Object({ pid: id, id: t.String({ format: 'uuid' }) })
const version = t.Object({ pid: id, version: t.Integer({ minimum: 0 }) })
const headers = t.Object({ 'idempotency-key': t.String({ minLength: 1, maxLength: 128 }) })
const response = { 200: t.Object({ data: t.Unknown() }), ...errorSchema }
const write = { headers, response }
export const AssistantRulesController = new Elysia({ prefix: '/project/:pid/assistant/rulesets' })
    .headers({ 'cache-control': 'private, no-store' })
    .derive(deriveUser)
    .get('/catalog', async ({ params, user }) => ({ data: await rules.read(user, params.pid, 'catalog') }),
        { params: project, response })
    .get('/active', async ({ params, user }) => ({ data: await rules.read(user, params.pid, 'active') }),
        { params: project, response })
    .get('/versions', ({ params, user, query }) => rules.read(user, params.pid, 'versions', query.cursor),
        { params: project, query: t.Object({ cursor: t.Optional(t.String({ maxLength: 256 })) }) })
    .get('/versions/:version', async ({ params, user }) => ({
        data: await rules.read(user, params.pid, 'version', String(params.version))
    }), { params: version, response })
    .post('/versions/:version/rollback', async ({ params, user, headers }) => ({
        data: await rules.write(user, params.pid, { action: 'create', restoredFrom: params.version }, headers['idempotency-key'])
    }), { params: version, ...write })
    .post('/drafts', async ({ params, user, headers }) => ({
        data: await rules.write(user, params.pid, { action: 'create' }, headers['idempotency-key'])
    }), { params: project, ...write })
    .get('/drafts/:id', async ({ params, user }) => ({
        data: await rules.read(user, params.pid, 'draft', params.id)
    }), { params: draft, response })
    .patch('/drafts/:id', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, {
            action: 'edit', id: params.id, revision: body.revision,
            payload: { overrides: body.overrides, customRules: body.customRules }
        }, headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({ revision: id, overrides: t.Unknown(), customRules: t.Array(t.Unknown(), { maxItems: 20 }) }) })
    .delete('/drafts/:id', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, { action: 'remove', id: params.id, revision: body.revision }, headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({ revision: id }) })
    .post('/drafts/:id/preview', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, { ...body, action: 'preview', id: params.id }, headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({
        revision: id, from: t.String({ format: 'date' }), to: t.String({ format: 'date' }), zone: t.String({ maxLength: 80 })
    }) })
    .post('/drafts/:id/publish', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, { ...body, action: 'publish', id: params.id }, headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({
        revision: id, expectedActiveVersion: t.Integer({ minimum: 0 }), previewId: t.String({ format: 'uuid' }),
        reason: t.String({ minLength: 1, maxLength: 240 }), acknowledgeNoData: t.Optional(t.Boolean())
    }) })
