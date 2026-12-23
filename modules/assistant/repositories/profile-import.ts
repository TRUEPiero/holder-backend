import type { PrismaClient } from '@prisma/client'
import { compile, defaults } from '../rules'
import { Amount } from '../facts'
import { conflict, digest } from './commands'
import type { Tx } from './runs'

export const system = 'system'
export const systemName = 'Системный'

export function normalizedRules(payload: unknown, engineVersion = 1) {
    const { enabled, priorities, params, reductions, comparison, custom } = compile(payload)
    const ordered = custom.map(rule => ({
        ...rule, categoryIds: [...rule.categoryIds].sort((a,b) => a-b)
    })).sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    return JSON.stringify({ engineVersion, enabled: [...enabled], priorities, params, reductions,
        specialDays: comparison.specialDays, custom: ordered }, (key, value) =>
        key === 'value' && typeof value === 'string' ? new Amount(value).toFixed() : value)
}

export async function initializeProfiles(tx: Tx, projectId: number) {
    const set = await tx.assistantRuleSet.upsert({ where: { projectId }, create: { projectId }, update: {} })
    if (await tx.assistantRuleProfile.findUnique({ where: { projectId_id: { projectId, id: system } } })) return set
    const versions = await tx.assistantRuleVersion.findMany({ where: { projectId }, orderBy: { version: 'asc' } })
    const drafts = await tx.assistantRuleDraft.findMany({ where: { projectId } })
    if ([...versions, ...drafts].some(row => row.engineVersion !== 1)) throw conflict()
    const fingerprints = new Map<string,string>()
    const byVersion = new Map<number,string>()
    const rows = [{ version: 0, payload: defaults }, ...versions]
    // Preserve the currently referenced number in each non-system group.
    const active = rows.find(row => row.version === set.activeVersion)
    if (!active) throw conflict()
    for (const row of [rows[0], active, ...versions]) {
        const fingerprint = digest(normalizedRules(row.payload))
        let id = fingerprints.get(fingerprint)
        if (!id) {
            const name = row.version ? 'Версия ' + row.version : systemName
            id = row.version ? crypto.randomUUID() : system
            await tx.assistantRuleProfile.create({ data: {
                projectId, id, name, normalized: name.toLowerCase(), version: row.version
            } })
            await tx.assistantRuleContent.create({ data: { projectId, engineVersion: 1, fingerprint, version: row.version } })
            fingerprints.set(fingerprint, id)
        }
        byVersion.set(row.version, id)
    }
    function profile(version: number) {
        const id = byVersion.get(version)
        if (!id) throw conflict()
        return id
    }
    if (versions.length) await tx.assistantRuleEvent.createMany({ data: versions.map((row,i) => ({
        projectId, profileId: profile(row.version), authorId: row.authorId, action: 'publish',
        fromVersion: versions[i-1]?.version ?? 0, version: row.version, reason: row.reason, createdAt: row.publishedAt
    })) })
    for (const draft of drafts) {
        await tx.assistantRulePreview.deleteMany({ where: { draftId: draft.id } })
        await tx.assistantRuleDraft.update({ where: { id: draft.id, projectId }, data: {
            profileId: profile(draft.baseVersion), profileRevision: 1, activeRevision: set.revision, updatedAt: draft.updatedAt
        } })
    }
    return tx.assistantRuleSet.update({ where: { projectId }, data: {
        activeProfileId: profile(set.activeVersion), lastVersion: versions.at(-1)?.version ?? 0
    } })
}

export async function importProfiles(db: PrismaClient) {
    const pending = await db.assistantRuleSet.findMany({ where: { profiles: { none: {} } }, select: { projectId: true } })
    for (const { projectId } of pending)
        await db.$transaction(tx => initializeProfiles(tx, projectId), { timeout: 60000 })
}
