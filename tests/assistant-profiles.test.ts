import { test, expect } from 'bun:test'
import { mergeRules } from '../modules/assistant/merge'
import { normalizedRules } from '../modules/assistant/repositories/profile-import'
import { defaults } from '../modules/assistant/rules'
import db from '../src/common/prisma'
import { initializeProfiles } from '../modules/assistant/repositories/profile-import'

test('legacy import preserves aliases, active id and draft age, rejects unsupported engine atomically', async () => {
    const marker = crypto.randomUUID()
    const user = await db.user.create({ data: { name: marker, email: marker+'@example.test', password: marker } })
    const project = await db.project.create({ data: { title: marker, ownerId: user.id } })
    const projectId = project.id
    const where = { projectId }
    const migrate = () => db.$transaction(tx => initializeProfiles(tx,projectId))
    try {
        await db.assistantRuleSet.create({ data: { projectId, activeVersion: 3, revision: 3 } })
        await db.assistantRuleVersion.createMany({ data: [1,2,3].map(version => ({
            projectId, authorId: user.id, version, reason: marker, digest: marker, engineVersion: 1,
            payload: { customRules: [], overrides: { A01: { growthPercent: version === 2 ? 40 : 33 } } }
        })) })
        const updatedAt = new Date(Date.now() - 86400000)
        const draft = await db.assistantRuleDraft.create({ data: {
            projectId, editorId: user.id, engineVersion: 2, baseVersion: 1, payload: defaults, updatedAt
        } })
        await expect(migrate()).rejects.toMatchObject({ status: 409 })
        expect(await db.assistantRuleProfile.count({ where })).toBe(0)
        await db.assistantRuleDraft.update({ where: { id: draft.id }, data: { engineVersion: 1, updatedAt } })
        const set = await migrate()
        expect(await migrate()).toEqual(set)
        expect(set.activeVersion).toBe(3)
        expect(await db.assistantRuleProfile.count({ where })).toBe(3)
        expect(await db.assistantRuleEvent.count({ where })).toBe(3)
        expect(await db.assistantRuleVersion.count({ where })).toBe(3)
        expect(await db.assistantRuleDraft.findUnique({ where: { id: draft.id } })).toMatchObject({
            profileId: set.activeProfileId, baseVersion: 1, updatedAt
        })
        expect(await db.assistantProjectPreference.count({ where })).toBe(0)
    } finally {
        await db.project.delete({ where: { id: projectId, title: marker } })
        await db.user.delete({ where: { id: user.id, name: marker } })
    }
})

const base = { overrides: { A01: { growthPercent: 33 } }, customRules: [] }
test('different fields survive, conflicting thresholds require a choice', () => {
    const mine = { ...base, overrides: { A01: { growthPercent: 35, enabled: false } } }
    const current = { ...base, overrides: { A01: { growthPercent: 40, priority: 0 } } }
    const result = mergeRules(base, mine, current, { 'overrides.A01.growthPercent': 'current' })
    expect(result.conflicts).toEqual(['overrides.A01.growthPercent'])
    expect(result.merged.overrides).toEqual({ A01: { growthPercent: 40, priority: 0, enabled: false } })
})

test('delete against edit is one conflict, independent rule survives', () => {
    const original = { key: 'first', priority: 30 }
    const added = { key: 'second', priority: 10 }
    const result = mergeRules({ ...base, customRules: [original] }, base,
        { ...base, customRules: [{ ...original, priority: 40 }, added] })
    expect(result.conflicts).toEqual(['customRules.first'])
    expect(result.merged.customRules).toEqual([added])
})

test('fingerprint uses effective defaults, engine, keys and exact decimals', () => {
    const explicit = { overrides: { A01: { enabled: true, growthPercent: 30 } }, customRules: [] }
    expect(normalizedRules(explicit)).toBe(normalizedRules(defaults))
    expect(normalizedRules(explicit, 2)).not.toBe(normalizedRules(defaults))
    expect(normalizedRules({ ...base, overrides: { A01: { enabled: false } } })).not.toBe(normalizedRules(defaults))
    const custom = (key: string, value: string) => normalizedRules({ ...base, customRules: [{
        key, enabled: true, scope: 'category', period: 'month', template: 'category_growth',
        priority: 50, cooldownDays: 14, condition: { metric: 'expense', op: 'gte', value }
    }] })
    expect(custom('first','100.00')).toBe(custom('first','100'))
    expect(custom('first','100')).not.toBe(custom('second','100'))
})
