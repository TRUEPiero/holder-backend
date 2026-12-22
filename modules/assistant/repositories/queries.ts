import type { Tx } from './runs'
import { NotFoundError } from '@common/errors'
import { conflict, invalid, digest } from './commands'
import type { ProfileKey } from '../preferences'

export type Page = { limit?: number, cursor?: string, code?: string, categoryId?: number,
    topic?: string, status?: string, from?: string, to?: string }
export type PersonalPatch = { revision: number, zone?: string, locale?: string, quietEnabled?: boolean, quietStart?: string,
    quietEnd?: string, dailyLimit?: number, hideAmounts?: boolean }

export class QueryRepository {
    async personal(tx: Tx, userId: number, input: PersonalPatch, now: Date) {
        const { revision, zone, locale, quietStart, quietEnd, quietEnabled, dailyLimit, hideAmounts } = input
        const data = { zone, locale, quietStart, quietEnd, quietEnabled, dailyLimit, hideAmounts }
        if (!revision) await tx.assistantPreference.create({ data: { userId, ...data } })
        else {
            const result = await tx.assistantPreference.updateMany({
                where: { userId, revision }, data: { ...data, revision: revision + 1 }
            })
            if (!result.count) throw conflict()
        }
        await tx.assistantProjectPreference.updateMany({
            where: { userId, enabled: true }, data: { nextRunAt: now, lastFullAt: null }
        })
    }

    recipient(tx: Tx, id: number) {
        return tx.user.findUniqueOrThrow({ where: { id }, select: { telegramId: true } })
    }

    async validateCategories(tx: Tx, projectId: number, ids: number[]) {
        const count = await tx.category.count({ where: { projectId, id: { in: ids } } })
        if (count !== ids.length) throw invalid()
    }

    async run(tx: Tx, profileId: number, id: string, now: Date) {
        const run = await tx.analysisRun.findFirst({ where: { id, profileId, expiresAt: { gt: now } } })
        if (!run) throw new NotFoundError('ANALYSIS')
        return { runId: run.id, status: run.status, asOf: run.asOf, completedAt: run.completedAt }
    }

    async insight(tx: Tx, profileId: number, id: string, now: Date) {
        const row = await tx.financialInsight.findFirst({
            where: { id, snapshot: { run: { profileId, expiresAt: { gt: now } } } },
            select: { id: true, code: true, categoryId: true, evidence: true, snapshot: {
                select: { run: { select: { asOf: true, ruleVersion: true } } }
            } }
        })
        if (!row) throw new NotFoundError('INSIGHT')
        return row
    }

    async page(tx: Tx, profileId: number, runId: string, type: 'insights' | 'recommendations',
        query: Page, now: Date) {
        const { cursor, limit = 20, from, to, categoryId, code, topic, status } = query
        const signature = (id: string) => digest(JSON.stringify([profileId, runId, type, limit, from, to, categoryId, code, topic, status, id]))
        const [after, checksum] = cursor ? Buffer.from(cursor, 'base64url').toString().split('/') : []
        if (cursor && (!after || signature(after) !== checksum)) throw conflict()
        const id = after ? { gt: after } : undefined
        const take = limit + 1
        const orderBy = { id: 'asc' as const }
        if (from && to && Date.parse(from) > Date.parse(to)) throw invalid()
        const range = { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined }
        const rows = type === 'insights'
            ? await tx.financialInsight.findMany({
                where: { id, runId, code, categoryId, snapshot: { run: { profileId, asOf: range, expiresAt: { gt: now } } } },
                select: { id: true, code: true, categoryId: true, evidence: true }, take, orderBy
            })
            : await tx.recommendation.findMany({
                where: { profileId, id, categoryId, topic, expiresAt: { gt: now }, asOf: range,
                    status: status ?? { in: ['new', 'viewed', 'accepted'] } },
                select: { id: true, status: true, version: true, topic: true, categoryId: true, insightId: true,
                    score: true, scoreParts: true, variants: true, expiresAt: true }, take, orderBy
            })
        const last = rows[limit - 1]?.id
        const nextCursor = rows.length > limit ? Buffer.from(last + '/' + signature(last)).toString('base64url') : null
        return { data: rows.slice(0, limit), nextCursor }
    }

    reactions(tx: Tx, key: ProfileKey, now: Date) {
        return tx.recommendation.findMany({
            where: { profile: key, status: 'accepted', expiresAt: { gt: now } },
            select: { id: true, outcome: { select: { status: true } } }, take: 20, orderBy: { asOf: 'desc' }
        })
    }
}
