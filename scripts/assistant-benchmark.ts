import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { container } from '../modules/containers'
import { day } from '../modules/assistant/periods'

const rollback = new Error('rollback benchmark')
const fixture = crypto.randomUUID()
const now = new Date()
const createdAt = new Date(+now - 250 * day)
let calls = 0
const connectionString = process.env.DATABASE_URL
if (!connectionString || process.env.ASSISTANT_BENCHMARK !== 'rollback') throw new Error('Explicit opt-in required')
const timed = new PrismaClient({ adapter: new PrismaPg({ connectionString }), log: [{ emit: 'event', level: 'query' }] })
timed.$on('query', () => { calls++ })

try {
    await timed.$transaction(async tx => {
        const owners = await tx.user.createManyAndReturn({
            data: Array.from({ length: 500 }, (_, i) => ({
                name: fixture, email: fixture + i + '@example.test', password: crypto.randomUUID()
            })), select: { id: true }
        })
        const userId = owners[0].id
        const project = await tx.project.create({ data: { title: fixture, ownerId: userId, createdAt } })
        const projectId = project.id
        const viewer = await tx.memberRole.findUniqueOrThrow({ where: { name: 'viewer' } })
        await tx.projectMember.createMany({ data: owners.slice(1).map(row => ({ projectId, userId: row.id, roleId: viewer.id })) })
        const account = await tx.cashbox.create({ data: { projectId, title: fixture, createdAt } })
        for (let batch = 0; batch < 25; batch++) {
            await tx.transaction.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({
                cashboxId: account.id, authorId: userId, amount: '1.23', type: 'expense' as const,
                createdAt: new Date(+now - (batch * 2000 + i) * 300000)
            })) })
        }
        await tx.assistantProjectPreference.createMany({
            data: owners.map(row => ({ userId: row.id, projectId, enabled: true, allowedTopics: [], nextRunAt: now }))
        })
        const started = performance.now()
        let processed = 0
        for (let i = 0; i < 10; i++) {
            const rows = await tx.assistantProjectPreference.findMany({
                where: { projectId, enabled: true, nextRunAt: { lte: now } },
                orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: 50
            })
            await tx.analysisRun.createMany({ data: rows.map(row => ({
                profileId: row.id, revision: row.revision, personalRevision: 0, ruleVersion: 0,
                kind: 'daily', slot: now, asOf: now, expiresAt: new Date(+now + 90 * day)
            })) })
            await tx.assistantProjectPreference.updateMany({
                where: { projectId, id: { in: rows.map(r => r.id) } }, data: { nextRunAt: null }
            })
            processed += rows.length
        }
        const queueMs = performance.now() - started
        const durations = []
        calls = 0
        for (let i = 0; i < 5; i++) {
            const start = performance.now()
            await container.assistantAnalysis.calculate(tx, { userId: owners[i].id, projectId }, now)
            durations.push(Math.round(performance.now() - start))
        }
        console.log({ processed, queueMs, durations, p95: Math.max(...durations),
            sqlQueriesPerAnalysis: calls / durations.length, maxRSS: process.resourceUsage().maxRSS })
        throw rollback
    }, { timeout: 180000 })
} catch (error) {
    if (error !== rollback) throw error
} finally {
    await timed.$disconnect()
}
