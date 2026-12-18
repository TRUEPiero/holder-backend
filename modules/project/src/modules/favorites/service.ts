import { NotFoundError } from '@common/errors'
import type { PrismaTxClient as Tx } from '@shared-types/index'
import { createHash } from 'node:crypto'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { UserEntity } from '../../../../user/src/modules/user/entities/User'
import type { ProjectService } from '../project/services'
import { conflict as concurrentChange } from '../transaction/classification/transaction'
import { card, type FavoriteRepository } from './repository'
import { conflict, fields, invalid, validateKey, type Fields, type Scope } from './entity'

export class FavoriteService {
    constructor(
        private readonly projects: ProjectService,
        private readonly repo: FavoriteRepository,
        private readonly transactions: Transactions
    ) {}

    private async checkLinks(tx: Tx, projectId: number, input: ReturnType<typeof fields>) {
        const { cashboxId, categoryId, tagIds } = input
        const box = await this.repo.account(tx, projectId, cashboxId)
        if (!box) throw new NotFoundError('CASHBOX')
        if (box.archivedAt) throw conflict()
        if (categoryId !== null) {
            const category = await this.repo.category(tx, projectId, categoryId)
            if (!category) throw new NotFoundError('CATEGORY')
            if (category.archivedAt) throw conflict()
        }
        if (tagIds.length && await this.repo.countTags(tx, projectId, tagIds) !== tagIds.length)
            throw new NotFoundError('TAG')
    }

    async claim(tx: Tx, scope: Scope, id: number, version: number) {
        const { projectId } = scope
        // Serialize new purchases with edits and deletion without consuming a version.
        const locked = await this.repo.lock(tx, scope, id, version)
        if (!locked.count) {
            const own = await this.repo.countOwned(tx, scope, id)
            if (!own) throw new NotFoundError('FAVORITE')
            throw conflict()
        }
        const favorite = await this.repo.get(scope, id, tx)
        if (!favorite.available) throw conflict()
        if (favorite.categoryId !== null) {
            const category = await this.repo.lockCategory(tx, projectId, favorite.categoryId)
            if (!category.count) throw conflict()
        }
        return favorite
    }

    private async scope(projectId: number, actor: UserEntity) {
        await this.projects.authorize(projectId, actor, ['project:read','cashbox:read','transaction:read','transaction:create'])
        return { projectId, userId: actor.getId() }
    }

    async get(pid: number, actor: UserEntity, id: number) {
        return this.repo.get(await this.scope(pid, actor), id)
    }

    async list(pid: number, actor: UserEntity, { limit = 50, afterId = 0 } = {}) {
        const scope = await this.scope(pid, actor)
        const rows = await this.repo.list(scope, afterId, limit)
        return { data: rows.slice(0, limit).map(card), nextAfterId: rows.length > limit ? rows[limit - 1].id : null }
    }

    async create(pid: number, actor: UserEntity, input: Fields, createKey: string) {
        const scope = await this.scope(pid, actor)
        validateKey(createKey)
        const value = fields(input)
        const fingerprint = createHash('sha256').update(JSON.stringify(value)).digest('hex')
        return this.transactions.serializable(concurrentChange, async tx => {
            const where = { ...scope, createKey }
            const existing = await this.repo.findByKey(tx, where)
            if (existing) {
                if (existing.deletedAt || existing.fingerprint !== fingerprint) throw conflict()
                return card(existing)
            }
            await this.checkLinks(tx, pid, value)
            const { tagIds, ...data } = value
            // A concurrent insert causes a serializable retry, then the original fingerprint is checked.
            const inserted = await this.repo.insert(tx, where, data, fingerprint)
            if (!inserted.count) throw conflict()
            const row = await this.repo.createdId(tx, where)
            await this.repo.insertTags(tx, pid, row.id, tagIds)
            return this.repo.get(scope, row.id, tx)
        })
    }

    async update(pid: number, actor: UserEntity, id: number, patch: Partial<Fields> & { version: number }) {
        const scope = await this.scope(pid, actor)
        const { version, ...changes } = patch
        if (!Object.keys(changes).length) throw invalid()
        return this.transactions.serializable(concurrentChange, async tx => {
            const previous = await this.repo.get(scope, id, tx)
            if (previous.version !== version) throw conflict()
            const value = fields({ ...previous, ...changes })
            await this.checkLinks(tx, pid, value)
            const { tagIds, ...data } = value
            const result = await this.repo.update(tx, scope, id, version, data)
            if (!result.count) throw conflict()
            if (changes.tagIds !== undefined) {
                await this.repo.clearTags(tx, pid, id)
                await this.repo.insertTags(tx, pid, id, tagIds)
            }
            return this.repo.get(scope, id, tx)
        })
    }

    async remove(pid: number, actor: UserEntity, id: number, version: number) {
        const scope = await this.scope(pid, actor)
        await this.repo.get(scope, id)
        const result = await this.repo.remove(scope, id, version)
        if (!result.count) throw conflict()
        return { id }
    }
}
