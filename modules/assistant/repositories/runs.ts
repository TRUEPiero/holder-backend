import type { AnalysisRun, AssistantProjectPreference, Prisma } from '@prisma/client'
import { AppError } from '@common/errors'
import { day } from '../periods'
import { publication, type Snapshot, type Feedback } from '../publication'
import type { ProfileKey } from '../preferences'

export type Tx = Prisma.TransactionClient
export const lifetime = 90 * day
export const quarter = 15 * 60_000
export function json(value: object): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value))
}

export class RunRepository {
    due(tx: Tx, now: Date) {
        return tx.assistantProjectPreference.findMany({
            where: { enabled: true, nextRunAt: { lte: now } },
            orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: 50
        })
    }

    async enqueue(tx: Tx, profile: AssistantProjectPreference, personalRevision: number, now: Date, kind: string) {
        const profileId = profile.id
        const current = await tx.analysisRun.findFirst({
            where: { profileId, revision: profile.revision, personalRevision, expiresAt: { gt: now },
                status: { in: ['queued', 'running', 'ready'] } }, orderBy: { asOf: 'desc' }
        })
        if (current && !current.completedAt) {
            await tx.assistantProjectPreference.updateMany({
                where: { id: profileId, nextRunAt: { lte: now } }, data: { nextRunAt: new Date(+now + quarter) }
            })
            return current
        }
        if (kind === 'manual' && current?.completedAt && +now - +current.completedAt < quarter)
            throw new AppError('ASSISTANT_RATE_LIMIT', 429, 'Refresh available after 15 minutes')
        const data = {
            profileId, revision: profile.revision, personalRevision, kind,
            ruleVersion: profile.ruleVersion, slot: new Date(Math.floor(+now / quarter) * quarter)
        }
        const run = await tx.analysisRun.upsert({
            where: { profileId_kind_slot_revision_personalRevision_ruleVersion: data },
            create: { ...data, asOf: now, expiresAt: new Date(+now + lifetime) }, update: {}
        })
        await tx.assistantProjectPreference.update({
            where: { id: profileId, revision: profile.revision }, data: { nextRunAt: new Date(+now + quarter) }
        })
        return run
    }

    async latest(tx: Tx, profileId: number, now: Date) {
        const where = { profileId, expiresAt: { gt: now } }
        const last = await tx.analysisRun.findFirst({ where, orderBy: { asOf: 'desc' } })
        if (!last) return null
        const ready = await tx.analysisRun.findFirst({
            where: { ...where, status: 'ready' }, orderBy: { asOf: 'desc' }, include: { snapshot: true }
        })
        if (!ready) return { ...last, snapshot: null }
        return { ...ready, status: last.status === 'failed' ? 'stale' : ready.status }
    }

    async claim(tx: Tx, now: Date, profileId?: number) {
        const available = { OR: [{ status: 'queued' }, { status: 'running', leaseUntil: { lte: now } }] }
        const row = await tx.analysisRun.findFirst({
            where: { profileId, ...available, expiresAt: { gt: now } },
            orderBy: [{ asOf: 'asc' }, { id: 'asc' }], include: { profile: true }
        })
        if (!row) return null
        const leaseUntil = new Date(+now + 120000)
        const result = await tx.analysisRun.updateMany({
            where: { id: row.id, attempt: row.attempt, ...available },
            data: { status: 'running', leaseUntil, attempt: { increment: 1 } }
        })
        return result.count ? { ...row, attempt: row.attempt + 1, leaseUntil } : null
    }

    fail(tx: Tx, run: AnalysisRun) {
        return tx.analysisRun.updateMany({
            where: { id: run.id, attempt: run.attempt, status: 'running' },
            data: { status: 'failed', leaseUntil: null }
        })
    }

    private async history(tx: Tx, profileId: number, key: ProfileKey, now: Date): Promise<Feedback> {
        const rows = await tx.recommendation.findMany({
            where: { profileId, expiresAt: { gt: now }, status: { in: ['accepted', 'hidden'] } },
            select: { id: true, categoryId: true, topic: true, fingerprint: true,
                feedback: { orderBy: { version: 'desc' }, take: 1 } }
        })
        return rows.flatMap(row => {
            const event = row.feedback[0]
            if (!event || (event.action !== 'accepted' && event.action !== 'hidden')) return []
            return [{ ...key, topic: row.topic, categoryId: row.categoryId, card: row.fingerprint,
                action: event.action, at: event.createdAt }]
        })
    }

    async publish(tx: Tx, run: AnalysisRun, key: ProfileKey, snapshot: Snapshot, now: Date) {
        if (snapshot.ruleVersion !== run.ruleVersion || snapshot.project.id !== run.profileId ||
            snapshot.personal.revision !== run.personalRevision || snapshot.project.revision !== run.revision) return false
        const profileId = run.profileId
        const guard = await tx.analysisRun.updateMany({
            where: { id: run.id, attempt: run.attempt, status: 'running', leaseUntil: { gt: now },
                expiresAt: { gt: now }, profile: { ...key, enabled: true, revision: run.revision, ruleVersion: run.ruleVersion } },
            data: { status: 'ready', completedAt: now, leaseUntil: null }
        })
        if (!guard.count) return false
        const result = publication(key, snapshot, await this.history(tx, profileId, key, now))
        await tx.financialSnapshot.create({
            data: { runId: run.id, dataThrough: run.asOf, payload: json(result.payload) }
        })
        const custom = snapshot.custom.map(match => ({ ...match, since: new Date(+now - match.cooldownDays * day) }))
        const previous = custom.length ? await tx.recommendation.findMany({
            where: { profileId, expiresAt: { gt: now }, fingerprint: { startsWith: 'custom/' } },
            select: { fingerprint: true, asOf: true }
        }) : []
        const ranked = new Map(result.ranked.map(r => [r.id, r]))
        for (const item of result.insights) {
            if (item.customKey) {
                const rule = custom.find(c => c.key === item.customKey)
                const prefix = 'custom/' + item.customKey + '/' + item.categoryId + '/'
                if (rule && previous.some(p => p.fingerprint !== item.id && p.fingerprint.startsWith(prefix) && p.asOf > rule.since))
                    continue
            }
            const insight = await tx.financialInsight.create({ data: {
                runId: run.id, fingerprint: item.id, code: item.topic,
                categoryId: item.categoryId, evidence: json(item.evidence)
            } })
            const priority = ranked.get(item.id)
            if (!priority) continue
            const identity = { profileId, fingerprint: item.id }
            const data = {
                insightId: insight.id, score: priority.score, scoreParts: json(priority.components),
                variants: json(item.variants), asOf: run.asOf
            }
            await tx.recommendation.upsert({
                where: { profileId_fingerprint: identity },
                create: { ...identity, ...data, topic: item.topic, categoryId: item.categoryId, expiresAt: run.expiresAt },
                update: { ...data, version: { increment: 1 } }
            })
        }
        await tx.recommendation.updateMany({
            where: { profileId, status: { in: ['new', 'viewed', 'snoozed'] }, asOf: { lt: run.asOf } },
            data: { status: 'expired', version: { increment: 1 } }
        })
        await tx.assistantProjectPreference.update({
            where: { id: profileId }, data: {
                lastRiskAt: run.asOf, ...(run.kind === 'risk' ? {} : { lastFullAt: run.asOf })
            }
        })
        return true
    }

    async erase(tx: Tx, userId: number, projectId?: number) {
        const where = { userId, projectId }
        await tx.assistantProjectPreference.deleteMany({ where })
        await tx.assistantCommand.deleteMany({ where, limit: 500 })
        if (projectId === undefined) await tx.assistantPreference.deleteMany({ where: { userId } })
        return tx.assistantErasure.create({ data: where })
    }

    async cleanup(tx: Tx, now: Date) {
        await tx.assistantRulePreview.deleteMany({ where: { expiresAt: { lte: now } }, limit: 500 })
        await tx.assistantRuleDraft.deleteMany({ where: { updatedAt: { lte: new Date(+now - 30 * day) } } })
        const where = { expiresAt: { lte: now } }
        await tx.recommendation.deleteMany({ where, limit: 500 })
        await tx.analysisRun.deleteMany({ where, limit: 500 })
        await tx.assistantCommand.deleteMany({ where, limit: 500 })
    }
}
