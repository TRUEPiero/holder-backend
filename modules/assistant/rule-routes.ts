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
const name = t.String({ minLength: 1, maxLength: 80 })
const number = t.Integer({ minimum: 0, maximum: 2147483647 })
const profileId = t.Union([t.Literal('system'), t.String({ format: 'uuid' })])
const profile = t.Object({ pid: id, profileId })
const paging = { cursor: t.Optional(t.String({ maxLength: 256 })), limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 })) }
const confirmation = { revision: id, expectedActiveRevision: number, confirmed: t.Literal(true) }
const activation = t.Object({ ...confirmation, version: number, reason: t.String({ minLength: 1, maxLength: 240 }) })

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
    .get('/profiles', ({ params, user, query }) => rules.list(user,params.pid,'profiles',query),
        { params: project, query: t.Object({ ...paging, archived: t.Optional(t.Boolean()) }) })
    .get('/history', ({ params, user, query }) => rules.list(user,params.pid,'history',query),
        { params: project, query: t.Object({ ...paging, profileId: t.Optional(profileId) }) })
    .get('/drafts', ({ params, user, query }) => rules.list(user,params.pid,'drafts',query),
        { params: project, query: t.Object({ ...paging }) })
    .get('/profiles/:profileId', async ({ params, user }) => ({
        data: await rules.read(user,params.pid,'profile',params.profileId)
    }), { params: profile, response })
    .post('/profiles', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'copy' },headers['idempotency-key'])
    }), { params: project, ...write, body: t.Object({ name, sourceVersion: number }) })
    .patch('/profiles/:profileId', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'rename', profileId: params.profileId },headers['idempotency-key'])
    }), { params: profile, ...write, body: t.Object({ name, revision: id }) })
    .post('/profiles/:profileId/activate', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'activate', profileId: params.profileId },headers['idempotency-key'])
    }), { params: profile, ...write, body: activation })
    .post('/profiles/:profileId/revert', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'revert', profileId: params.profileId },headers['idempotency-key'])
    }), { params: profile, ...write, body: activation })
    .post('/profiles/:profileId/archive', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'archive', profileId: params.profileId },headers['idempotency-key'])
    }), { params: profile, ...write, body: t.Object(confirmation) })
    .post('/profiles/:profileId/restore', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'restore', profileId: params.profileId },headers['idempotency-key'])
    }), { params: profile, ...write, body: t.Object(confirmation) })
    .get('/drafts/:id/merge', async ({ params, user }) => ({
        data: await rules.read(user,params.pid,'merge',params.id)
    }), { params: draft, response })
    .post('/drafts/:id/rebase', async ({ params, user, body, headers }) => ({
        data: await rules.write(user,params.pid,{ ...body, action: 'rebase', id: params.id },headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({
        revision: id, profileRevision: id, expectedActiveRevision: number,
        resolutions: t.Record(t.String(), t.Union([t.Literal('mine'), t.Literal('current')]))
    }) })
    .post('/drafts', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, { ...body, action: 'create' }, headers['idempotency-key'])
    }), { params: project, ...write, body: t.Optional(t.Object({ profileId, name })) })
    .get('/drafts/:id', async ({ params, user }) => ({
        data: await rules.read(user, params.pid, 'draft', params.id)
    }), { params: draft, response })
    .patch('/drafts/:id', async ({ params, user, body, headers }) => ({
        data: await rules.write(user, params.pid, {
            action: 'edit', name: body.name, id: params.id, revision: body.revision,
            payload: { overrides: body.overrides, customRules: body.customRules }
        }, headers['idempotency-key'])
    }), { params: draft, ...write, body: t.Object({ revision: id, name: t.Optional(name), overrides: t.Unknown(), customRules: t.Array(t.Unknown(), { maxItems: 20 }) }) })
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
        revision: id, profileRevision: t.Optional(id), expectedActiveRevision: t.Optional(number), expectedActiveVersion: t.Integer({ minimum: 0 }), previewId: t.String({ format: 'uuid' }),
        reason: t.String({ minLength: 1, maxLength: 240 }), acknowledgeNoData: t.Optional(t.Boolean())
    }) })
