import { createHash } from 'node:crypto'
import db from '@common/prisma'
import type { UserEntity } from '../../../../user/src/modules/user/entities/User'
import type { ProjectService } from '../project/services'
import { serializable } from '../transaction/classification/transaction'
import { card, checkLinks, conflict, fields, include, insertTags, invalid, read, validateKey, type Fields } from './repository'

export class FavoriteService {
    constructor(private projects: ProjectService) {}

    private async scope(projectId: number, actor: UserEntity) {
        await this.projects.authorize(projectId, actor, ['project:read','cashbox:read','transaction:read','transaction:create'])
        return { projectId, userId: actor.getId() }
    }

    async get(pid: number, actor: UserEntity, id: number) {
        return read(db, await this.scope(pid, actor), id)
    }

    async list(pid: number, actor: UserEntity, { limit = 50, afterId = 0 } = {}) {
        const scope = await this.scope(pid, actor)
        const rows = await db.favoriteTransaction.findMany({
            where: { ...scope, deletedAt: null, id: { gt: afterId } }, orderBy: { id: 'asc' }, take: limit + 1, include
        })
        return { data: rows.slice(0, limit).map(card), nextAfterId: rows.length > limit ? rows[limit - 1].id : null }
    }

    async create(pid: number, actor: UserEntity, input: Fields, createKey: string) {
        const scope = await this.scope(pid, actor)
        validateKey(createKey)
        const value = fields(input)
        const fingerprint = createHash('sha256').update(JSON.stringify(value)).digest('hex')
        return serializable(async tx => {
            const where = { ...scope, createKey }
            const existing = await tx.favoriteTransaction.findFirst({ where, include })
            if (existing) {
                if (existing.deletedAt || existing.fingerprint !== fingerprint) throw conflict()
                return card(existing)
            }
            await checkLinks(tx, pid, value)
            const { tagIds, ...data } = value
            // A concurrent insert causes a serializable retry, then the original fingerprint is checked.
            const inserted = await tx.favoriteTransaction.createMany({ data: [{ ...where, ...data, fingerprint }], skipDuplicates: true })
            if (!inserted.count) throw conflict()
            const row = await tx.favoriteTransaction.findFirstOrThrow({ where, select: { id: true } })
            await insertTags(tx, pid, row.id, tagIds)
            return read(tx, scope, row.id)
        })
    }

    async update(pid: number, actor: UserEntity, id: number, patch: Partial<Fields> & { version: number }) {
        const scope = await this.scope(pid, actor)
        const { version, ...changes } = patch
        if (!Object.keys(changes).length) throw invalid()
        return serializable(async tx => {
            const previous = await read(tx, scope, id)
            if (previous.version !== version) throw conflict()
            const value = fields({ ...previous, ...changes })
            await checkLinks(tx, pid, value)
            const { tagIds, ...data } = value
            const result = await tx.favoriteTransaction.updateMany({
                where: { ...scope, id, version, deletedAt: null }, data: { ...data, version: { increment: 1 } }
            })
            if (!result.count) throw conflict()
            if (changes.tagIds !== undefined) {
                await tx.favoriteTag.deleteMany({ where: { projectId: pid, favoriteId: id } })
                await insertTags(tx, pid, id, tagIds)
            }
            return read(tx, scope, id)
        })
    }

    async remove(pid: number, actor: UserEntity, id: number, version: number) {
        const scope = await this.scope(pid, actor)
        await read(db, scope, id)
        const result = await db.favoriteTransaction.updateMany({
            where: { ...scope, id, version, deletedAt: null }, data: { deletedAt: new Date(), version: { increment: 1 } }
        })
        if (!result.count) throw conflict()
        return { id }
    }
}
