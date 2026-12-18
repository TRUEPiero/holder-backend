import db from '@common/prisma'
import { AccessDeniedError, NotFoundError } from '@common/errors'
import type { Category } from '@prisma/client'
import type { ProjectService } from '../../project/services'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import { ProjectPolicy } from '../../../policies/project.policy'
import { conflict, invalid, serializable } from './transaction'

type Page = { limit?: number, afterId?: number }

function pageOptions(projectId: number, { limit = 50, afterId = 0 }: Page) {
    return { where: { projectId, id: { gt: afterId } }, take: limit + 1, orderBy: { id: 'asc' } as const }
}

function page<T extends { id: number }>(rows: T[], limit = 50) {
    const data = rows.slice(0, limit)
    return { data, nextAfterId: rows.length > limit ? data[limit - 1].id : null }
}

function titleOf(input: string) {
    const title = input.trim()
    if (!title || [...title].length > 80) throw invalid()
    return title
}

export function categoryView({ id, title, parentId, archivedAt }: Category) {
    return { id, title, parentId, archived: archivedAt !== null }
}

export class CatalogService {
    constructor(private readonly projects: ProjectService) {}

    private async authorizeManager(projectId: number, user: UserEntity) {
        const project = await this.projects.authorize(projectId, user, 'project:update')
        const role = ProjectPolicy.getMemberRole(project, user)
        if (role?.name !== 'owner' && role?.name !== 'editor') throw new AccessDeniedError()
    }

    async categories(projectId: number, user: UserEntity, query: Page) {
        await this.projects.authorize(projectId, user, 'transaction:read')
        const options = pageOptions(projectId, query)
        const rows = await db.category.findMany({
            ...options, where: { ...options.where, archivedAt: null }
        })
        return page(rows.map(categoryView), query.limit)
    }

    async create(projectId: number, user: UserEntity, input: { title: string, parentId?: number | null }) {
        await this.authorizeManager(projectId, user)
        const title = titleOf(input.title)
        const parentId = input.parentId ?? null
        return serializable(async tx => {
            if (parentId !== null) {
                const parent = await tx.category.findFirst({ where: { projectId, id: parentId } })
                if (!parent) throw new NotFoundError('CATEGORY')
                if (parent.archivedAt) throw conflict()
                if (parent.parentId !== null) throw invalid()
            }
            return categoryView(await tx.category.create({ data: { projectId, title, parentId } }))
        })
    }

    async update(projectId: number, id: number, user: UserEntity, input: { title?: string, archived?: boolean }) {
        await this.authorizeManager(projectId, user)
        if ((input.title !== undefined) === (input.archived !== undefined)) throw invalid()
        return serializable(async tx => {
            const row = await tx.category.findFirst({ where: { projectId, id } })
            if (!row) throw new NotFoundError('CATEGORY')
            if (row.archivedAt) {
                if (input.archived) return categoryView(row)
                throw conflict()
            }
            if (input.archived && await tx.category.findFirst({ where: { projectId, parentId: id, archivedAt: null } }))
                throw conflict()
            const data = input.title !== undefined ? { title: titleOf(input.title) } : { archivedAt: new Date() }
            return categoryView(await tx.category.update({ where: { id, projectId }, data }))
        })
    }

    async tags(projectId: number, user: UserEntity, query: Page) {
        await this.projects.authorize(projectId, user, 'transaction:read')
        const rows = await db.transactionTag.findMany({
            ...pageOptions(projectId, query), select: { id: true, title: true }
        })
        return page(rows, query.limit)
    }

    async tag(projectId: number, user: UserEntity, input: string) {
        await this.projects.authorize(projectId, user, 'transaction:create')
        const title = titleOf(input)
        return db.transactionTag.upsert({
            where: { projectId_title: { projectId, title } },
            create: { projectId, title }, update: { title }, select: { id: true, title: true }
        })
    }
}
