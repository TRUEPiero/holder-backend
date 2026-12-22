import { test, expect } from 'bun:test'
import { weeklySlot, quietUntil, deliveryResult } from '../modules/assistant/delivery-service'
import { personalDefaults } from '../modules/assistant/preferences'
import { DeliveryRepository } from '../modules/assistant/repositories/delivery'
import { transactions } from '../modules/containers/jobs'
import { conflict } from '../modules/assistant/repositories/commands'
import { container } from '../modules/containers'
import { DeliveryService } from '../modules/assistant/delivery-service'
import { i18n } from '../modules/bot/core/i18n'
import db from '../src/common/prisma'

test('Monday, DST, quiet hours and delivery failure semantics', () => {
    const monday = new Date('2026-12-21T04:00Z')
    expect(weeklySlot(monday, 'Asia/Yekaterinburg', 1, '09:00').due).toEqual(monday)
    expect(quietUntil(new Date('2026-12-21T22:00Z'), personalDefaults)).toEqual(new Date('2026-12-22T08:00Z'))
    expect(quietUntil(new Date('2026-12-21T08:00Z'), personalDefaults)).toBeNull()
    expect(weeklySlot(new Date('2025-03-09T14:00Z'), 'America/New_York', 7, '02:30').due)
        .toEqual(new Date('2025-03-09T07:00Z'))
    expect(deliveryResult({ error_code: 429, parameters: { retry_after: 90 } }, 1).delay).toBe(90000)
    expect(deliveryResult({ error_code: 429 }, 3).state).toBe('failed')
    expect(deliveryResult({ error_code: 403 }, 2).disable).toBe(true)
    expect(deliveryResult(new Error('timeout'), 1).state).toBe('unknown')
})

test('only one worker can reserve the last slot across projects', async () => {
    const userId = -Math.ceil(Math.random() * 2000000000)
    const now = new Date()
    const to = new Date(+now + 60000)
    const repo = new DeliveryRepository()
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
    const reserve = (index: number) => transactions.serializable(conflict,
        tx => repo.reserve(tx, userId, ids[index], 2, now, now, to))
    try {
        expect(await reserve(0)).toBe(true)
        await Promise.allSettled([reserve(1), reserve(2)])
        expect(await db.assistantQuota.count({ where: { userId } })).toBe(2)
        expect(await reserve(0)).toBe(true)
    } finally {
        await db.assistantQuota.deleteMany({ where: { userId, deliveryId: { in: ids } } })
    }
})

test('queued weekly report rechecks privacy, retries 429 and disables recipient after 403', async () => {
    const marker = crypto.randomUUID()
    const { user, project, profile, account } = await db.$transaction(async tx => {
        const user = await tx.user.create({ data: {
            email: marker + '@example.test', password: crypto.randomUUID(), name: 'Test', telegramId: marker
        } })
        const project = await tx.project.create({ data: { title: marker, ownerId: user.id } })
        const profile = await tx.assistantProjectPreference.create({ data: {
            projectId: project.id, userId: user.id, enabled: true, recipient: marker, weeklyEnabled: true, allowedTopics: []
        } })
        const account = await tx.cashbox.create({ data: { title: marker, projectId: project.id } })
        await tx.transaction.create({ data: {
            amount: '12345', description: 'private', cashboxId: account.id, authorId: user.id,
            createdAt: new Date('2026-12-17'), type: 'expense'
        } })
        return { user, project, profile, account }
    })
    let now = new Date('2026-12-21T09:00Z')
    const service = new DeliveryService(transactions, new DeliveryRepository(), container.assistantAnalysis, i18n, () => now)
    try {
        const data = await container.assistantAnalysis.snapshot({ userId: user.id, projectId: project.id }, now)
        await db.$transaction(tx => service.queue(tx, data))
        await db.$transaction(tx => service.queue(tx, data))
        expect(await db.assistantDelivery.count({ where: { profileId: profile.id } })).toBe(1)
        await db.assistantPreference.create({ data: { userId: user.id, hideAmounts: true } })
        const texts: string[] = []
        const send = async (_recipient: string, text: string) => {
            texts.push(text)
            throw { error_code: texts.length === 1 ? 429 : 403, parameters: { retry_after: 60 } }
        }
        expect(await service.deliver(send, profile.id)).toBe(true)
        expect(texts[0]).not.toContain('12345')
        expect(texts[0]).not.toContain('private')
        expect(await service.deliver(send, profile.id)).toBe(false)
        now = new Date(+now + 60000)
        expect(await service.deliver(send, profile.id)).toBe(true)
        expect(await db.assistantProjectPreference.findUnique({ where: { id: profile.id } }))
            .toMatchObject({ enabled: true, recipient: null, weeklyEnabled: false })
        const repo = new DeliveryRepository()
        await db.$transaction(async tx => {
            const updated = await tx.assistantProjectPreference.update({
                where: { id: profile.id }, data: { weeklyEnabled: true, recipient: marker, revision: { increment: 1 } }
            })
            await repo.enqueue(tx, profile.id, updated.revision, 'week/2026-12-14', 3, now)
            expect(await tx.assistantDelivery.count({ where: { profileId: profile.id } })).toBe(1)
            await repo.enqueue(tx, profile.id, updated.revision, 'expired', 3, new Date(+now - 86400000))
            expect(await repo.claim(tx, now, profile.id)).toBeNull()
        })
    } finally {
        await db.$transaction(async tx => {
            await tx.assistantQuota.deleteMany({ where: { userId: user.id } })
            await tx.transaction.deleteMany({ where: { authorId: user.id, cashboxId: account.id } })
            await tx.cashbox.delete({ where: { id: account.id, projectId: project.id } })
            await tx.project.delete({ where: { id: project.id, ownerId: user.id, title: marker } })
            await tx.user.delete({ where: { id: user.id, email: marker + '@example.test' } })
        })
    }
}, 30000)
