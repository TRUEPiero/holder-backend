import type { AssistantRuleDraft } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { conflict, digest } from './commands'
import { json, type Tx } from './runs'
import { day } from '../periods'
import { defaults, type Rules } from '../rules'

export class RuleRepository {
    async version(tx: Tx, projectId: number, version: number) {
        if (version === 0) return { version, payload: defaults, engineVersion: 1 }
        const row = await tx.assistantRuleVersion.findUnique({ where: { projectId_version: { projectId, version } } })
        if (!row) throw new NotFoundError('RULE_VERSION')
        if (row.engineVersion !== 1) throw conflict()
        return row
    }

    async active(tx: Tx, projectId: number) {
        const set = await tx.assistantRuleSet.findUnique({ where: { projectId } })
        const { version, payload, engineVersion } = await this.version(tx, projectId, set?.activeVersion ?? 0)
        return { version, payload, engineVersion }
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

    async validate(tx: Tx, projectId: number, rules: Rules) {
        const ids = [...new Set(rules.custom.flatMap(rule => rule.categoryIds))]
        if (!ids.length) return
        const count = await tx.category.count({ where: { projectId, id: { in: ids }, archivedAt: null } })
        if (count !== ids.length) throw new NotFoundError('CATEGORY')
    }

    async draft(tx: Tx, projectId: number, id: string, now: Date) {
        const row = await tx.assistantRuleDraft.findFirst({
            where: { id, projectId, updatedAt: { gt: new Date(+now - 30 * day) } }
        })
        if (!row) throw new NotFoundError('RULE_DRAFT')
        if (row.engineVersion !== 1) throw conflict()
        return row
    }

    async create(tx: Tx, projectId: number, editorId: number, restoredFrom?: number) {
        const parent = await tx.assistantRuleSet.upsert({ where: { projectId }, create: { projectId }, update: {} })
        const source = await this.version(tx, projectId, restoredFrom ?? parent.activeVersion)
        if (!source.payload || typeof source.payload !== 'object') throw conflict()
        return tx.assistantRuleDraft.create({ data: {
            projectId, editorId, restoredFrom, engineVersion: 1, baseVersion: parent.activeVersion, payload: json(source.payload)
        } })
    }

    async edit(tx: Tx, draft: AssistantRuleDraft, editorId: number, payload?: object) {
        const where = { id: draft.id, projectId: draft.projectId, revision: draft.revision }
        if (!payload) {
            await tx.assistantRuleDraft.delete({ where })
            return { deleted: true }
        }
        await tx.assistantRulePreview.deleteMany({ where: { draftId: draft.id } })
        return tx.assistantRuleDraft.update({ where, data: { payload: json(payload), editorId, revision: { increment: 1 } } })
    }

    preview(tx: Tx, draft: AssistantRuleDraft, zone: string, from: Date, to: Date, noData: boolean, now: Date) {
        return tx.assistantRulePreview.create({ data: {
            draftId: draft.id, revision: draft.revision, digest: digest(JSON.stringify(draft.payload)),
            zone, from, to, noData, expiresAt: new Date(+now + 1800000)
        } })
    }

    async publish(tx: Tx, draft: AssistantRuleDraft, authorId: number,
        input: { previewId: string, expectedActiveVersion: number, acknowledgeNoData?: boolean, reason: string }, now: Date) {
        const { projectId, baseVersion, payload, restoredFrom, engineVersion } = draft
        const hash = digest(JSON.stringify(payload))
        const preview = await tx.assistantRulePreview.findFirst({ where: {
            id: input.previewId, draftId: draft.id, revision: draft.revision, expiresAt: { gt: now }, digest: hash
        } })
        if (!preview || (preview.noData && !input.acknowledgeNoData) || input.expectedActiveVersion !== baseVersion ||
            !payload || typeof payload !== 'object') throw conflict()
        const version = baseVersion + 1
        const updated = await tx.assistantRuleSet.updateMany({
            where: { projectId, activeVersion: baseVersion }, data: { activeVersion: version, revision: { increment: 1 } }
        })
        if (!updated.count) throw conflict()
        const published = await tx.assistantRuleVersion.create({ data: {
            projectId, authorId, version, digest: hash, restoredFrom, engineVersion, payload: json(payload), reason: input.reason
        } })
        await tx.assistantProjectPreference.updateMany({
            where: { projectId }, data: { ruleVersion: version, revision: { increment: 1 }, lastFullAt: null, nextRunAt: now }
        })
        await tx.assistantRuleDraft.delete({ where: { id: draft.id } })
        return published
    }

}
