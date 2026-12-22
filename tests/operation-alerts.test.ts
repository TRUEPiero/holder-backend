import { test, expect } from 'bun:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { container } = await import('../modules/containers')

test('F16 bounded query count for one and 100 subscribers', async () => {
    const db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
        log: [{ emit: 'event', level: 'query' }]
    })
    let queries = 0
    db.$on('query', () => queries++)
    const rollback = new Error('rollback')
    try {
        await expect(db.$transaction(async tx => {
            const marker = crypto.randomUUID()
            const users = await tx.user.createManyAndReturn({ data: Array.from({ length: 100 }, (_, i) => ({
                name: 'Test', email: marker + i + '@example.test', password: 'unused', telegramId: marker + i
            })) })
            const project = await tx.project.create({ data: { title: marker, ownerId: users[0].id } })
            const projectId = project.id
            const role = await tx.memberRole.create({ data: { name: marker } })
            for (const entity of ['project','cashbox','transaction'] as const) {
                const key = { entity, setting: 'read' as const }
                const permission = await tx.permission.upsert({ where: { entity_setting: key }, create: key, update: {} })
                await tx.rolePermissions.create({ data: { roleId: role.id, permissionId: permission.id } })
            }
            await tx.projectMember.createMany({ data: users.slice(1).map(user => ({ userId: user.id, roleId: role.id, projectId })) })
            let baseline = 0
            for (const size of [1, 100]) {
                await tx.operationSubscription.createMany({ data: users.slice(0, size).map(user => ({
                    userId: user.id, recipient: user.telegramId, enabled: true, projectId
                })), skipDuplicates: true })
                const transfer = await tx.transfer.create({ data: {} })
                queries = 0
                const started = performance.now()
                await container.operationAlerts.posted(tx, projectId, transfer.id)
                console.info('[posted]', size, queries, Math.round(performance.now() - started), 'ms')
                if (size === 1) baseline = queries
                expect(queries).toBeGreaterThan(0)
                expect(queries).toBeLessThanOrEqual(baseline + 4)
                expect(await tx.operationDelivery.count({ where: { transferId: transfer.id } })).toBe(size)
            }
            throw rollback
        }, { timeout: 15000 })).rejects.toBe(rollback)
    } finally {
        await db.$disconnect()
    }
}, 20000)
