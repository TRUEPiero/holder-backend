import { expect, test } from 'bun:test'
import db from '../src/common/prisma'
import { container } from '../modules/containers'
import { PreferenceRepository } from '../modules/assistant/repository'
import { IdentityRepository } from '../modules/user/src/modules/user/repositories/identity'
import { validZone } from '../modules/assistant/preferences'

test('assistant consent belongs to the viewer and the project, even for an owner', async () => {
    const rollback = new Error('rollback fixture')
    const assistant = container.assistant
    await expect(db.$transaction(async tx => {
        const create = (name: string) => tx.user.create({
            data: { name, email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID() }
        })
        const owner = await create('Owner')
        const viewer = await create('Viewer')
        const project = await tx.project.create({ data: { title: 'Assistant', ownerId: owner.id } })
        const other = await tx.project.create({ data: { title: 'Other', ownerId: owner.id } })
        const key = { userId: viewer.id, projectId: project.id }
        const role = await tx.memberRole.create({ data: { name: crypto.randomUUID() } })
        for (const entity of ['project', 'cashbox', 'transaction'] as const) {
            const key = { entity, setting: 'read' as const }
            const permission = await tx.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
            await tx.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
        }
        const member = await tx.projectMember.create({ data: { ...key, roleId: role.id } })
        const actor = { getId: () => viewer.id }
        const read = () => assistant.read(tx, actor, project.id)
        expect((await read()).project).toMatchObject({ enabled: false, weeklyEnabled: false, urgentTypes: [] })
        await expect(assistant.read(tx, actor, other.id)).rejects.toThrow('ACCESS_DENIED')
        const repo = new PreferenceRepository()
        expect(await repo.save(tx, key, 0, { enabled: true, weeklyEnabled: true, recipient: 'fixture' })).toBe(true)
        expect((await assistant.requireEnabled(tx, key)).project.weeklyEnabled).toBe(true)
        expect((await assistant.read(tx, { getId: () => owner.id }, project.id)).project.enabled).toBe(false)
        await new IdentityRepository().disableSubscriptions(tx, viewer.email)
        expect((await read()).project).toMatchObject({ enabled: true, weeklyEnabled: false, recipient: null })
        expect(await repo.save(tx, key, 1, { enabled: false })).toBe(false)
        await tx.projectMember.update({ where: { id: member.id }, data: { isDeleted: true } })
        await repo.revoke(tx, key)
        await expect(read()).rejects.toThrow('ACCESS_DENIED')
        await tx.projectMember.update({ where: { id: member.id }, data: { isDeleted: false } })
        await expect(assistant.requireEnabled(tx, key)).rejects.toThrow('ASSISTANT_DISABLED')
        throw rollback
    })).rejects.toBe(rollback)
})

test('personal time zone must be recognized', () => {
    expect(validZone('Asia/Yekaterinburg')).toBe(true)
    expect(validZone('Unknown/Invalid')).toBe(false)
})
