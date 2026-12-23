import { test, expect } from 'bun:test'
import { Elysia } from 'elysia'
import db from '../src/common/prisma'
import { jwtPlugin } from '../src/plugins/jwt'
import { errorHandler } from '../src/plugins/errorHandler'
import { AssistantRulesController } from '../modules/assistant/rule-routes'
import { compile } from '../modules/assistant/rules'
import { container } from '../modules/containers'

test('settings-only editor, parallel edits and publication, expiry and immutable rollback', async () => {
    const marker = crypto.randomUUID()
    const { owner, editor, project, role, foreign } = await db.$transaction(async tx => {
        const create = (name: string) => tx.user.create({ data: {
            name, email: marker + name + '@example.test', password: crypto.randomUUID()
        } })
        const owner = await create('owner')
        const editor = await create('editor')
        const project = await tx.project.create({ data: { title: marker, ownerId: owner.id } })
        const foreign = await tx.project.create({ data: { title: marker, ownerId: owner.id } })
        const role = await tx.memberRole.create({ data: { name: marker } })
        const key = { entity: 'settings', setting: 'update' } as const
        const permission = await tx.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
        await tx.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
        await tx.projectMember.create({ data: { userId: editor.id, projectId: project.id, roleId: role.id } })
        return { owner, editor, project, role, foreign }
    })
    try {
        const app = new Elysia().onError(errorHandler).use(jwtPlugin).use(AssistantRulesController)
        async function send(path: string, method: string, body?: object, actor = owner, pid = project.id) {
            const token = await app.decorator.jwt.sign({ sub: String(actor.id), version: 0 })
            return app.handle(new Request('http://localhost/project/' + pid + '/assistant/rulesets' + path, {
                method, headers: { cookie: 'access_token=' + token, 'idempotency-key': crypto.randomUUID(),
                    ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body)
            }))
        }
        async function create(actor = owner, version?: number) {
            const res = await send(version === undefined ? '/drafts' : '/versions/' + version + '/rollback', 'POST', undefined, actor)
            expect(res.status).toBe(200)
            return db.assistantRuleDraft.findFirstOrThrow({
                where: { projectId: project.id, editorId: actor.id }, orderBy: { updatedAt: 'desc' }
            })
        }
        const draft = await create(editor)
        const path = '/drafts/' + draft.id
        const update = { revision: 1, overrides: { A01: { growthPercent: 20 } }, customRules: [] }
        const race = await Promise.all([send(path, 'PATCH', update, editor), send(path, 'PATCH', update)])
        expect(race.map(r => r.status).sort()).toEqual([200, 409])
        expect((await send(path, 'GET', undefined, owner, foreign.id)).status).toBe(404)
        const period = { revision: 2, from: '2025-01-01', to: '2025-01-31', zone: 'UTC' }
        expect((await send(path + '/preview', 'POST', period, editor)).status).toBe(403)
        const check = async (id: string, revision: number) => {
            expect((await send('/drafts/' + id + '/preview', 'POST', { ...period, revision })).status).toBe(200)
            return db.assistantRulePreview.findFirstOrThrow({ where: { draftId: id }, orderBy: { expiresAt: 'desc' } })
        }
        const first = await check(draft.id, 2)
        const safe = await send('/drafts', 'GET', undefined, editor)
        expect(await safe.json()).toMatchObject({ data: [{ previewId: first.id, proofStatus: 'no_data' }] })
        const manager = await send('/profiles', 'GET', undefined, editor)
        expect(await manager.json()).toMatchObject({ ruleCatalog: { engineVersion: 1 } })
        expect(first.noData).toBe(true)
        const foreignCategory = await db.category.create({ data: { projectId: foreign.id, title: 'Private' } })
        const custom = {
            key: 'growth', scope: 'category', categoryIds: [foreignCategory.id], enabled: true,
            period: 'month', template: 'category_growth', priority: 50, cooldownDays: 14,
            condition: { all: [{ metric: 'expense', op: 'gte', value: '100' }] }
        }
        expect((await send(path, 'PATCH', { ...update, revision: 2, customRules: [custom] })).status).toBe(404)
        const publish = (id: string, revision: number, previewId: string, expectedActiveVersion: number) =>
            send('/drafts/' + id + '/publish', 'POST', {
                revision, previewId, expectedActiveVersion, reason: 'integration', acknowledgeNoData: true
            })
        await db.assistantRulePreview.update({ where: { id: first.id }, data: { expiresAt: new Date(0) } })
        expect((await publish(draft.id, 2, first.id, 0)).status).toBe(409)
        const verified = await check(draft.id, 2)
        const another = await create()
        expect((await send('/drafts/' + another.id, 'PATCH', update)).status).toBe(200)
        const other = await check(another.id, 2)
        const publishers = await Promise.all([publish(draft.id, 2, verified.id, 0), publish(another.id, 2, other.id, 0)])
        expect(publishers.map(r => r.status).sort()).toEqual([200, 409])
        for (const version of [1, 0]) {
            const restored = await create(owner, version === 1 ? 0 : 1)
            const preview = await check(restored.id, 1)
            expect((await publish(restored.id, 1, preview.id, version)).status).toBe(200)
        }
        const where = { projectId: project.id }
        const versions = await db.assistantRuleVersion.findMany({ where, orderBy: { version: 'asc' } })
        expect(versions.map(row => row.restoredFrom)).toEqual([null])
        const profiles = await db.assistantRuleProfile.findMany({ where })
        const customProfile = profiles.find(row => row.version === 1)
        const system = profiles.find(row => row.id === 'system')
        if (!customProfile || !system) throw new Error('Missing published or system profile')
        for (let i = 0; i < 20; i++) {
            const target = i % 2 ? customProfile : system
            const activate = (expectedActiveRevision: number) => send('/profiles/' + target.id + '/activate','POST',{
                expectedActiveRevision, confirmed: true, reason: 'switch', revision: target.revision, version: target.version
            })
            if (i === 2) expect((await activate(3)).status).toBe(409)
            expect((await activate(i+3)).status).toBe(200)
        }
        expect(await db.assistantRuleVersion.count({ where })).toBe(1)
        expect((await send('/profiles?archived=false','GET')).status).toBe(200)
        expect((await send('/history','GET')).status).toBe(200)
        expect((await send('/drafts','GET',undefined,editor)).status).toBe(200)
        const historical = new Date('2023-01-01')
        await db.project.update({ where: { id: project.id }, data: { createdAt: historical } })
        const account = await db.cashbox.create({ data: {
            title: marker, projectId: project.id, createdAt: historical
        } })
        const group = await db.category.create({ data: { projectId: project.id, title: marker } })
        const history = ['2024-12-09','2024-12-16','2024-12-23','2024-12-30','2025-01-06']
        // Isolate A01. One big payment would also trigger A08, a 20% check change would trigger A02.
        const purchases = history.flatMap((date, index) => Array.from({ length: index === 4 ? 22 : 20 }, (_, hour) => ({
            cashboxId: account.id, authorId: owner.id, type: 'expense' as const, categoryId: group.id,
            amount: index !== 4 ? '250' : hour === 21 ? '225' : '275',
            createdAt: new Date(Date.parse(date) + hour * 3600000)
        })))
        await db.transaction.createMany({ data: purchases })
        const candidate = await create()
        const previous = compile(candidate.payload)
        const growthPercent = previous.comparison.growthPercent === 20 ? 30 : 20
        const url = '/drafts/' + candidate.id
        const body = { revision: 1, overrides: { A01: { growthPercent } }, customRules: [] }
        expect((await send(url, 'PATCH', body)).status).toBe(200)
        const simulate = () => send(url + '/preview', 'POST', { ...period, from: '2025-01-06', to: '2025-01-12' })
        const comparison = await simulate()
        expect(comparison.status).toBe(200)
        expect(await comparison.json()).toMatchObject({ data: {
            added: growthPercent === 20 ? 1 : 0, removed: growthPercent === 20 ? 0 : 1, noData: false
        } })
        const categoryRule = { ...custom, categoryIds: [group.id], condition: { all: [
            { metric: 'growthPercent', op: 'gte', value: '20' },
            { metric: 'delta', op: 'gte', value: '1000' },
            { metric: 'purchaseCount', op: 'gte', value: 1 }
        ] }, period: 'week' }
        expect((await send(url, 'PATCH', { ...body, revision: 2, customRules: [categoryRule] })).status).toBe(200)
        expect((await simulate()).status).toBe(409)
        const trial = await send(url + '/preview', 'POST', {
            ...period, revision: 3, from: '2025-01-06', to: '2025-01-12'
        })
        expect(trial.status).toBe(200)
        expect(await trial.json()).toMatchObject({ data: { counts: growthPercent === 20 ? { A01: 1 } : { growth: 1 } } })
        const attempt = (rule: object) => send(url, 'PATCH', { ...body, revision: 3, customRules: [rule] })
        for (const condition of [
            { all: [] }, { any: [{ metric: 'remaining', op: 'gt', value: '1' }] },
            { metric: 'expense', op: 'gt', value: 'not-a-number' },
            { all: Array(11).fill(categoryRule.condition.all[0]) }
        ]) expect((await attempt({ ...categoryRule, condition })).status).toBe(422)
        const disabled = { ...body, revision: 3, overrides: { A01: { enabled: false } }, customRules: [categoryRule] }
        expect((await send(url, 'PATCH', disabled)).status).toBe(200)
        const suppressed = await send(url + '/preview', 'POST', {
            ...period, revision: 4, from: '2025-01-06', to: '2025-01-12'
        })
        expect(suppressed.status).toBe(200)
        expect(await suppressed.json()).toMatchObject({ data: { added: 0, counts: { A07: 1 } } })
        const monday = await send(url + '/preview', 'POST', {
            ...period, revision: 4, from: '2024-10-15', to: '2025-01-12'
        })
        expect(monday.status).toBe(200)
        expect(await db.assistantDelivery.count({ where: { profile: where } })).toBe(0)
        expect(await db.recommendation.count({ where: { profile: where } })).toBe(0)
        expect(await db.transaction.count({ where: { cashboxId: account.id } })).toBe(102)
        expect(await db.assistantProjectPreference.count({ where })).toBe(0)
        const actor = await container.userService.getById(owner.id)
        expect(await container.assistantRules.read(actor, project.id, 'active')).toMatchObject({ version: 1 })
    } finally {
        await db.$transaction(async tx => {
            const ids = [owner.id, editor.id]
            await tx.assistantCommand.deleteMany({ where: { userId: { in: ids } } })
            await tx.projectMember.deleteMany({ where: { projectId: project.id, roleId: role.id } })
            await tx.rolePermissions.deleteMany({ where: { roleId: role.id } })
            await tx.memberRole.delete({ where: { id: role.id, name: marker } })
            await tx.transaction.deleteMany({ where: { authorId: owner.id, cashbox: { projectId: project.id, title: marker } } })
            await tx.cashbox.deleteMany({ where: { projectId: project.id, title: marker } })
            await tx.category.deleteMany({ where: { projectId: project.id, title: marker } })
            await tx.category.deleteMany({ where: { projectId: foreign.id, project: { title: marker } } })
            await tx.project.deleteMany({ where: { id: { in: [project.id, foreign.id] }, ownerId: owner.id, title: marker } })
            await tx.user.deleteMany({ where: { id: { in: ids }, email: { startsWith: marker } } })
        })
    }
}, 30000)
