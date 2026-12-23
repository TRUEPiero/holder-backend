import type { AssistantRuleSet, AssistantRuleProfile, AssistantRuleDraft } from '@prisma/client'
import { AppError, NotFoundError } from '@common/errors'
import { conflict, digest, invalid } from './commands'
import type { Tx } from './runs'
import { day } from '../periods'
import { compile, defaults, type Rules } from '../rules'
import { system, systemName, normalizedRules } from './profile-import'
import { mergeRules, type Choices } from '../merge'

type Change = { profileId: string, revision: number, expectedActiveRevision?: number,
    action: 'rename' | 'archive' | 'restore' | 'activate' | 'revert', name?: string,
    version?: number, confirmed?: boolean, reason?: string }
export type ProfileCommand = Change | { action: 'copy', name: string, sourceVersion: number }
export type Page = { cursor?: string, limit?: number, archived?: boolean, profileId?: string }
export type Rebase = { action: 'rebase', id: string, revision: number, profileRevision: number,
    expectedActiveRevision: number, resolutions: Choices }

export function title(value?: string) {
    const name = value?.trim()
    if (!name || name.length > 80) throw invalid()
    return name
}

function pagination(scope: string, cursor?: string) {
    if (!cursor) return {}
    const [date,id,hash] = Buffer.from(cursor,'base64url').toString().split('/')
    if (!id || hash !== digest([scope,date,id].join('/'))) throw conflict()
    return { date: new Date(date), id }
}

function page<T extends { id: string }>(rows: T[], scope: string, limit: number, date: (row: T) => Date) {
    const data = rows.slice(0,limit)
    const last = data.at(-1)
    if (!last || rows.length <= limit) return { data, nextCursor: null }
    const key = date(last).toISOString() + '/' + last.id
    return { data, nextCursor: Buffer.from(key + '/' + digest(scope + '/' + key)).toString('base64url') }
}

const virtual = (projectId: number) => ({ projectId, name: systemName, normalized: systemName.toLowerCase(),
    version: 0, id: system, revision: 1, archived: false, updatedAt: new Date(0) })

export class ProfileRepository {
    async version(tx: Tx, projectId: number, version: number) {
        if (version === 0) return { version, payload: defaults, engineVersion: 1 }
        const row = await tx.assistantRuleVersion.findUnique({ where: { projectId_version: { projectId, version } } })
        if (!row) throw new NotFoundError('RULE_VERSION')
        return row
    }

    async validate(tx: Tx, projectId: number, rules: Rules) {
        const ids = [...new Set(rules.custom.flatMap(rule => rule.categoryIds))]
        if (!ids.length) return
        const count = await tx.category.count({ where: { projectId, id: { in: ids }, archivedAt: null } })
        if (count !== ids.length) throw new NotFoundError('CATEGORY')
    }

    async profile(tx: Tx, projectId: number, id: string) {
        const row = await tx.assistantRuleProfile.findUnique({ where: { projectId_id: { projectId, id } } })
        if (row) return row
        if (id === system) return virtual(projectId)
        throw new NotFoundError('RULE_PROFILE')
    }

    async active(tx: Tx, projectId: number) {
        const set = await tx.assistantRuleSet.findUnique({ where: { projectId } })
        const profile = await this.profile(tx, projectId, set?.activeProfileId ?? system)
        const { version, payload, engineVersion } = await this.version(tx, projectId, set?.activeVersion ?? 0)
        if (engineVersion !== 1) throw conflict()
        return { version, payload, engineVersion, profileId: profile.id, name: profile.name, activeRevision: set?.revision ?? 0 }
    }

    async detail(tx: Tx, projectId: number, id: string) {
        const profile = await this.profile(tx,projectId,id)
        const { payload, engineVersion } = await this.version(tx,projectId,profile.version)
        const blockedReason = await this.blocked(tx,profile,payload,engineVersion)
        return { ...profile, payload, engineVersion, blockedReason, canActivate: !blockedReason,
            active: await this.active(tx,projectId) }
    }

    private async blocked(tx: Tx, profile: AssistantRuleProfile, payload: unknown, engine: number) {
        if (profile.archived) return 'archived'
        if (engine !== 1) return 'engine'
        try {
            await this.validate(tx,profile.projectId,compile(payload))
            return null
        } catch (error) {
            if (error instanceof NotFoundError) return 'category'
            if (error instanceof AppError && error.status === 422) return 'invalid'
            throw error
        }
    }

    async list(tx: Tx, projectId: number, kind: string, query: Page) {
        const { cursor, limit = 20, archived = false, profileId } = query
        const scope = [projectId,kind,archived,profileId].join('/')
        const { date,id } = pagination(scope,cursor)
        const take = limit + 1
        if (kind === 'history') {
            if (profileId) await this.profile(tx,projectId,profileId)
            const rows = await tx.assistantRuleEvent.findMany({
                where: { projectId, profileId, OR: date ? [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: id } }] : undefined },
                include: { profile: { select: { name: true, revision: true, archived: true, version: true } } },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take
            })
            return page(rows,scope,limit,r => r.createdAt)
        }
        const OR = date ? [{ updatedAt: { lt: date } }, { updatedAt: date, id: { lt: id } }] : undefined
        const orderBy = [{ updatedAt: 'desc' as const }, { id: 'desc' as const }]
        const active = await this.active(tx,projectId)
        if (kind === 'profiles') {
            const rows = await tx.assistantRuleProfile.findMany({ where: { projectId, archived, OR }, orderBy, take })
            if (!cursor && !archived && !rows.length) rows.push(virtual(projectId))
            const result = page(rows,scope,limit,r => r.updatedAt)
            const snapshots = await tx.assistantRuleVersion.findMany({ where: { projectId, version: { in: result.data.map(p => p.version) } } })
            const data = []
            for (const profile of result.data) {
                const snapshot = snapshots.find(v => v.version === profile.version)
                const blockedReason = await this.blocked(tx,profile,snapshot?.payload ?? defaults,snapshot?.engineVersion ?? 1)
                data.push({ ...profile, blockedReason, canActivate: !blockedReason })
            }
            return { ...result, data, active }
        }
        const now = new Date()
        const rows = await tx.assistantRuleDraft.findMany({
            where: { projectId, OR, updatedAt: { gt: new Date(+now - 30*day) } }, orderBy, take,
            include: { previews: { orderBy: { expiresAt: 'desc' }, take: 1, select: { id: true, revision: true, expiresAt: true, noData: true } } }
        })
        const result = page(rows,scope,limit,r => r.updatedAt)
        const profiles = await tx.assistantRuleProfile.findMany({ where: { projectId, id: { in: result.data.map(d => d.profileId) } } })
        return { ...result, active, data: result.data.map(({ payload, previews, ...draft }) => {
            const profile = profiles.find(p => p.id === draft.profileId)
            const stale = draft.profileRevision !== profile?.revision || draft.baseVersion !== profile?.version ||
                draft.activeRevision !== active.activeRevision
            const proof = previews[0]
            const ready = !stale && proof && proof.expiresAt > now && proof.revision === draft.revision
            return { ...draft, stale, profileName: profile?.name, archived: profile?.archived,
                expiresAt: new Date(+draft.updatedAt + 30*day), previewId: ready ? proof.id : null,
                proofStatus: ready ? proof.noData ? 'no_data' : 'ready' : 'missing' }
        }) }
    }

    async createProfile(tx: Tx, projectId: number, authorId: number, name: string, version: number) {
        await this.version(tx,projectId,version)
        const row = await tx.assistantRuleProfile.create({ data: {
            projectId, version, name: title(name), normalized: title(name).toLowerCase()
        } })
        await this.log(tx,row,authorId,'copy',version,name)
        return row
    }

    protected log(tx: Tx, profile: AssistantRuleProfile, authorId: number, action: string, fromVersion: number, reason: string) {
        return tx.assistantRuleEvent.create({ data: { projectId: profile.projectId, profileId: profile.id, authorId,
            action, fromVersion, version: profile.version, reason } })
    }

    async manage(tx: Tx, set: AssistantRuleSet, actor: number, input: ProfileCommand) {
        const { projectId } = set
        if (input.action === 'copy') return this.createProfile(tx,projectId,actor,input.name,input.sourceVersion)
        const row = await this.profile(tx,projectId,input.profileId)
        if (input.revision !== row.revision || row.id === system && input.action !== 'activate') throw conflict()
        const where = { projectId_id: { projectId, id: row.id } }
        if (input.action !== 'rename') {
            if (!input.confirmed) throw invalid()
            if (input.expectedActiveRevision !== set.revision) throw conflict()
        }
        if (input.action === 'activate' || input.action === 'revert') {
            const { version, action } = input
            if (version === undefined || !input.reason?.trim()) throw invalid()
            if (action === 'activate' && version !== row.version) throw conflict()
            if (action === 'revert' && !await tx.assistantRuleEvent.findFirst({ where: { projectId, profileId: row.id, version } }))
                throw new NotFoundError('RULE_VERSION')
            const snapshot = await this.version(tx,projectId,version)
            const blocked = await this.blocked(tx,row,snapshot.payload,snapshot.engineVersion)
            if (blocked) throw new AppError('RULE_BLOCKED',409,'Cannot apply rules: ' + blocked)
            return this.apply(tx,set,row,actor,version,action,input.reason,'reused')
        }
        if (row.archived !== (input.action === 'restore') || input.action === 'archive' && set.activeProfileId === row.id)
            throw conflict()
        const name = input.action === 'rename' ? title(input.name) : row.name
        const updated = await tx.assistantRuleProfile.update({ where, data: {
            name, normalized: name.toLowerCase(), archived: input.action === 'archive', revision: { increment: 1 }
        } })
        await this.log(tx,updated,actor,input.action,row.version,name)
        return updated
    }

    protected async apply(tx: Tx, set: AssistantRuleSet, row: AssistantRuleProfile, authorId: number,
        version: number, action: string, reason: string, outcome: string) {
        const { projectId, id } = row
        const switching = action === 'activate'
        const effective = switching || id === set.activeProfileId
        const previous = switching ? set.activeVersion : row.version
        const snapshot = await this.version(tx,projectId,version)
        const changed = normalizedRules(snapshot.payload) !== normalizedRules((await this.version(tx,projectId,previous)).payload)
        const result = { ...snapshot, profileId: id, activeRevision: set.revision, outcome }
        if (!changed && (!switching || set.activeProfileId === id)) return { ...result, outcome: 'unchanged' }
        const profile = switching ? row : await tx.assistantRuleProfile.update({
            where: { projectId_id: { projectId, id } }, data: { version, revision: { increment: 1 } }
        })
        await this.log(tx,profile,authorId,action,previous,reason)
        if (effective) {
            await tx.assistantRuleSet.update({ where: { projectId, revision: set.revision }, data: {
                activeVersion: changed ? version : set.activeVersion, activeProfileId: id, revision: { increment: 1 }
            } })
            result.activeRevision++
            // Equivalent legacy numbers refer to the same effective rules. Keep existing run references valid.
            if (changed) await tx.assistantProjectPreference.updateMany({ where: { projectId },
                data: { ruleVersion: version, revision: { increment: 1 }, lastFullAt: null, nextRunAt: new Date() } })
        }
        return { ...result, outcome: switching ? 'activated' : outcome }
    }

    async comparison(tx: Tx, draft: AssistantRuleDraft, resolutions: Choices = {}) {
        const { projectId, profileId, payload: mine } = draft
        const profile = await this.profile(tx,projectId,profileId)
        const base = (await this.version(tx,projectId,draft.baseVersion)).payload
        const current = (await this.version(tx,projectId,profile.version)).payload
        const active = await this.active(tx,projectId)
        return { base, mine, current, ...mergeRules(base,mine,current,resolutions), revision: draft.revision,
            profileRevision: profile.revision, activeRevision: active.activeRevision, version: profile.version }
    }

    async rebase(tx: Tx, draft: AssistantRuleDraft, editorId: number, input: Rebase) {
        const change = await this.comparison(tx,draft,input.resolutions)
        if (change.profileRevision !== input.profileRevision || change.activeRevision !== input.expectedActiveRevision ||
            change.conflicts.some(path => !Object.hasOwn(input.resolutions,path)) ||
            Object.keys(input.resolutions).length !== change.conflicts.length) throw conflict()
        await this.validate(tx,draft.projectId,compile(change.merged))
        await tx.assistantRulePreview.deleteMany({ where: { draftId: draft.id } })
        return tx.assistantRuleDraft.update({ where: { id: draft.id, projectId: draft.projectId, revision: draft.revision },
            data: { editorId, payload: JSON.parse(JSON.stringify(change.merged)), baseVersion: change.version,
                legacy: draft.legacy && draft.profileId === system,
                profileRevision: change.profileRevision, activeRevision: change.activeRevision, revision: { increment: 1 } } })
    }
}
