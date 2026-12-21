import type { Transactions } from '../../../../../../src/repositories/transactions'
import type { CatalogRepository } from '../repositories/catalog'
import { AccessDeniedError, NotFoundError } from '@common/errors'
import type { Category } from '@prisma/client'
import type { ProjectService } from '../../project/services'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import { ProjectPolicy } from '../../../policies/project.policy'
import { conflict, invalid } from './transaction'

export type Page = { limit?: number, afterId?: number }

function page<T extends { id: number }>(rows: T[], limit = 50) {
    const data = rows.slice(0, limit)
    return { data, nextAfterId: rows.length > limit ? data[limit - 1].id : null }
}

function titleOf(input: string) {
    const title = input.trim()
    if (!title || [...title].length > 80) throw invalid()
    return title
}

export function categoryView({ id, title, parentId, archivedAt }: Pick<Category, 'id' | 'title' | 'parentId' | 'archivedAt'>) {
    return { id, title, parentId, archived: archivedAt !== null }
}

export class CatalogService {
    constructor(
        private readonly projects: ProjectService,
        private readonly repo: CatalogRepository,
        private readonly transactions: Transactions
    ) {}

    private async authorizeManager(projectId: number, user: UserEntity) {
        const project = await this.projects.authorize(projectId, user, 'project:update')
        const role = ProjectPolicy.getMemberRole(project, user)
        if (role?.name !== 'owner' && role?.name !== 'editor') throw new AccessDeniedError()
    }

    async categories(projectId: number, user: UserEntity, query: Page) {
        await this.projects.authorize(projectId, user, 'transaction:read')
        const rows = await this.repo.categories(projectId, query)
        return page(rows.map(categoryView), query.limit)
    }

    async create(projectId: number, user: UserEntity, input: { title: string, parentId?: number | null }) {
        await this.authorizeManager(projectId, user)
        const title = titleOf(input.title)
        const parentId = input.parentId ?? null
        return this.transactions.serializable(conflict, async tx => {
            if (parentId !== null) {
                const parent = await this.repo.parent(tx, projectId, parentId)
                if (!parent) throw new NotFoundError('CATEGORY')
                if (parent.archivedAt) throw conflict()
                if (parent.parentId !== null) throw invalid()
            }
            return categoryView(await this.repo.create(tx, projectId, title, parentId))
        })
    }

    async update(projectId: number, id: number, user: UserEntity, input: { title?: string, archived?: boolean }) {
        await this.authorizeManager(projectId, user)
        if ((input.title !== undefined) === (input.archived !== undefined)) throw invalid()
        return this.transactions.serializable(conflict, async tx => {
            const row = await this.repo.category(tx, projectId, id)
            if (!row) throw new NotFoundError('CATEGORY')
            if (row.archivedAt) {
                if (input.archived) return categoryView(row)
                throw conflict()
            }
            if (input.archived && await this.repo.activeChild(tx, projectId, id))
                throw conflict()
            const data = input.title !== undefined ? { title: titleOf(input.title) } : { archivedAt: new Date() }
            return categoryView(await this.repo.update(tx, projectId, id, data))
        })
    }

    async tags(projectId: number, user: UserEntity, query: Page) {
        await this.projects.authorize(projectId, user, 'transaction:read')
        const rows = await this.repo.tags(projectId, query)
        return page(rows, query.limit)
    }

    async tag(projectId: number, user: UserEntity, input: string) {
        await this.projects.authorize(projectId, user, 'transaction:create')
        const title = titleOf(input)
        return this.repo.tag(projectId, title)
    }
}
