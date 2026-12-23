import type { AssistantRuleDraft } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { conflict, digest } from './commands'
import { json, type Tx } from './runs'
import { day } from '../periods'
import { ProfileRepository, title } from './profiles'
import { initializeProfiles, normalizedRules, system } from './profile-import'
import type { AssistantRuleSet } from '@prisma/client'

export class RuleRepository extends ProfileRepository {
    initialize(tx: Tx, projectId: number) {
        return initializeProfiles(tx,projectId)
    }

    async versions(tx: Tx, projectId: number, cursor?: string) {
        const [value, hash] = cursor ? Buffer.from(cursor, 'base64url').toString().split('/') : []
        if (cursor && hash !== digest(projectId + '/' + value)) throw conflict()
        const rows = await tx.assistantRuleVersion.findMany({
            where: { projectId, version: value ? { lt: Number(value) } : undefined }, orderBy: { version: 'desc' }, take: 21
        })
        const last = rows[19]?.version
        const nextCursor = rows.length > 20 ? Buffer.from(last + '/' + digest(projectId + '/' + last)).toString('base64url') : null
        return { data: rows.slice(0, 20), nextCursor }
    }

    async draft(tx: Tx, projectId: number, id: string, now: Date) {
        const row = await tx.assistantRuleDraft.findFirst({
            where: { id, projectId, updatedAt: { gt: new Date(+now - 30 * day) } }
        })
        if (!row) throw new NotFoundError('RULE_DRAFT')
        if (row.engineVersion !== 1) throw conflict()
        return row
    }

    async create(tx: Tx, set: AssistantRuleSet, editorId: number, input: {
        restoredFrom?: number, name?: string, profileId?: string
    }) {
        const { projectId } = set
        const profile = await this.profile(tx,projectId,input.profileId ?? set.activeProfileId)
        if (profile.archived || input.profileId === system) throw conflict()
        const source = await this.version(tx,projectId,input.restoredFrom ?? profile.version)
        if (!source.payload || typeof source.payload !== 'object' || source.engineVersion !== 1) throw conflict()
        return tx.assistantRuleDraft.create({ data: {
            projectId, editorId, restoredFrom: input.restoredFrom, engineVersion: 1, baseVersion: profile.version,
            payload: json(source.payload), profileId: profile.id, name: title(input.name ?? profile.name),
            legacy: !input.profileId, profileRevision: profile.revision, activeRevision: set.revision
        } })
    }

    async edit(tx: Tx, draft: AssistantRuleDraft, editorId: number, payload?: object, name?: string) {
        const where = { id: draft.id, projectId: draft.projectId, revision: draft.revision }
        if (!payload) {
            await tx.assistantRuleDraft.delete({ where })
            return { deleted: true }
        }
        await tx.assistantRulePreview.deleteMany({ where: { draftId: draft.id } })
        return tx.assistantRuleDraft.update({ where, data: { name: name === undefined ? undefined : title(name), payload: json(payload), editorId, revision: { increment: 1 } } })
    }

    preview(tx: Tx, draft: AssistantRuleDraft, zone: string, from: Date, to: Date, noData: boolean, now: Date) {
        return tx.assistantRulePreview.create({ data: {
            draftId: draft.id, revision: draft.revision, digest: digest(JSON.stringify(draft.payload)),
            zone, from, to, noData, expiresAt: new Date(+now + 1800000)
        } })
    }

    async publish(tx: Tx, set: AssistantRuleSet, draft: AssistantRuleDraft, authorId: number,
        input: { profileRevision?: number, expectedActiveRevision?: number, previewId: string, expectedActiveVersion: number, acknowledgeNoData?: boolean, reason: string }, now: Date) {
        const { projectId, baseVersion, payload, restoredFrom, engineVersion } = draft
        const hash = digest(JSON.stringify(payload))
        const preview = await tx.assistantRulePreview.findFirst({ where: {
            id: input.previewId, draftId: draft.id, revision: draft.revision, expiresAt: { gt: now }, digest: hash
        } })
        if (!preview || (preview.noData && !input.acknowledgeNoData) || input.expectedActiveVersion !== set.activeVersion ||
            !payload || typeof payload !== 'object') throw conflict()
        if (!input.reason.trim() || !draft.legacy && (input.profileRevision !== draft.profileRevision ||
            input.expectedActiveRevision !== set.revision)) throw conflict()
        const normalized = normalizedRules(payload)
        const fingerprint = digest(normalized)
        const match = await tx.assistantRuleContent.findUnique({
            where: { projectId_engineVersion_fingerprint: { projectId, engineVersion, fingerprint } }
        })
        const version = match?.version ?? set.lastVersion + 1
        if (match) {
            if (normalizedRules((await this.version(tx,projectId,version)).payload) !== normalized) throw conflict()
        } else {
            await tx.assistantRuleSet.update({ where: { projectId }, data: { lastVersion: version } })
            await tx.assistantRuleVersion.create({ data: {
                projectId, authorId, version, digest: hash, restoredFrom, engineVersion, payload: json(payload), reason: input.reason
            } })
            await tx.assistantRuleContent.create({ data: { projectId, engineVersion, fingerprint, version } })
        }
        let profile = await this.profile(tx,projectId,draft.profileId)
        let action = 'publish'
        if (profile.id === system && version !== 0) {
            profile = await this.createProfile(tx,projectId,authorId,'Версия ' + version + ' · ' + draft.id.slice(0,8),version)
            action = 'activate'
        }
        const outcome = match ? 'reused' : 'created'
        const result = await this.apply(tx,set,profile,authorId,version,action,input.reason,outcome)
        await tx.assistantRuleDraft.delete({ where: { id: draft.id, projectId } })
        return { ...result, outcome: result.outcome === 'activated' ? outcome : result.outcome }
    }
}
