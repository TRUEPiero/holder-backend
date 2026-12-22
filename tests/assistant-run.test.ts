import { test, expect } from 'bun:test'
import { randomUUID } from 'node:crypto'
import db from '../src/common/prisma'
import { CommandRepository, conflict } from '../modules/assistant/repositories/commands'
import { transactions } from '../modules/containers/jobs'
import { RunRepository, lifetime } from '../modules/assistant/repositories/runs'
import { container } from '../modules/containers'

test('leases fence old workers, erasure and exact expiry prevent publication', async () => {
    const rollback = new Error('rollback fixture')
    await expect(db.$transaction(async tx => {
        const owner = await tx.user.create({ data: {
            name: 'Test', email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID()
        } })
        const project = await tx.project.create({ data: { title: 'Assistant', ownerId: owner.id } })
        const key = { userId: owner.id, projectId: project.id }
        const profile = await tx.assistantProjectPreference.create({
            data: { ...key, enabled: true, allowedTopics: [] }
        })
        const now = new Date()
        const repo = new RunRepository()
        const first = await repo.enqueue(tx, profile, 0, now, 'manual')
        const second = await repo.enqueue(tx, profile, 0, now, 'manual')
        expect(first.id).toBe(second.id)
        const worker = await repo.claim(tx, now, profile.id)
        if (!worker) throw new Error('Missing lease')
        expect(await repo.claim(tx, now, profile.id)).toBeNull()
        const next = await repo.claim(tx, worker.leaseUntil, profile.id)
        if (!next) throw new Error('Lease not reclaimed')
        const data = await container.assistantAnalysis.calculate(tx, key, now)
        expect(await repo.publish(tx, worker, key, data, worker.leaseUntil)).toBe(false)
        expect(await repo.publish(tx, next, key, { ...data, ruleVersion: 1 }, worker.leaseUntil)).toBe(false)
        expect(await repo.publish(tx, next, key, data, worker.leaseUntil)).toBe(true)
        expect(await repo.publish(tx, next, key, data, worker.leaseUntil)).toBe(false)
        await expect(repo.enqueue(tx, profile, 0, worker.leaseUntil, 'manual')).rejects.toThrow('ASSISTANT_RATE_LIMIT')
        const read = (offset: number) => repo.latest(tx, profile.id, new Date(+now + offset))
        expect((await read(lifetime - 1))?.status).toBe('ready')
        expect(await read(lifetime)).toBeNull()
        const later = new Date(+now + 3600000)
        await repo.enqueue(tx, profile, 0, later, 'manual')
        const failed = await repo.claim(tx, later, profile.id)
        if (!failed) throw new Error('Missing second lease')
        await repo.fail(tx, failed)
        expect((await read(3600000))?.status).toBe('stale')
        await repo.erase(tx, owner.id, project.id)
        expect(await read(0)).toBeNull()
        expect(await repo.publish(tx, next, key, data, now)).toBe(false)
        throw rollback
    }, { timeout: 15000 })).rejects.toBe(rollback)
})

test('two database sessions cannot both claim the same analysis', async () => {
    const marker = randomUUID()
    const { user, project, profile } = await db.$transaction(async tx => {
        const user = await tx.user.create({ data: {
            name: 'Assistant test', email: marker + '@example.test', password: randomUUID()
        } })
        const project = await tx.project.create({ data: { title: marker, ownerId: user.id } })
        const profile = await tx.assistantProjectPreference.create({
            data: { userId: user.id, projectId: project.id, enabled: true, allowedTopics: [] }
        })
        await new RunRepository().enqueue(tx, profile, 0, new Date(), 'manual')
        return { user, project, profile }
    })
    try {
        const claim = () => db.$transaction(tx => new RunRepository().claim(tx, new Date(), profile.id))
        const results = await Promise.all([claim(), claim()])
        expect(results.filter(Boolean)).toHaveLength(1)
        const key = { userId: user.id, projectId: project.id }
        const now = new Date()
        const card = await db.recommendation.create({ data: {
            profileId: profile.id, fingerprint: marker, topic: 'A01', score: '0.5',
            scoreParts: {}, variants: [], asOf: now, expiresAt: new Date(+now + lifetime)
        } })
        const input = { action: 'accept' as const, version: 1 }
        const react = (token: string) => transactions.serializable(conflict, tx =>
            new CommandRepository().execute(tx, key, card.id, token, input, now,
                () => container.recommendations.react(tx, profile.id, project.id, 'UTC', card.id, input, now)))
        const race = await Promise.allSettled([react('http'), react('telegram')])
        expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1)
        const token = race[0].status === 'fulfilled' ? 'http' : 'telegram'
        expect(await react(token)).toMatchObject({ status: 'accepted', version: 2 })
        expect(await db.recommendationOutcome.count({ where: { cardId: card.id } })).toBe(1)
        expect(await db.transaction.count({ where: { authorId: user.id } })).toBe(0)
    } finally {
        await db.$transaction(async tx => {
            await tx.assistantCommand.deleteMany({ where: { userId: user.id, projectId: project.id } })
            await tx.project.delete({ where: { id: project.id, title: marker, ownerId: user.id } })
            await tx.user.delete({ where: { id: user.id, email: marker + '@example.test' } })
        })
    }
})
