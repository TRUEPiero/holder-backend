import type { Prisma } from '@prisma/client'
import { categoryView } from './catalog'
import { invalid } from './transaction'

export type Selection = { categoryId?: number | null, tagIds?: number[] }

function validId(id: number) {
    return Number.isInteger(id) && id > 0 && id <= 2147483647
}

export function normalize({ categoryId, tagIds, tag }: Selection & { tag?: unknown }): Selection {
    if (categoryId != null && !validId(categoryId)) throw invalid()
    if (tagIds === undefined) return { categoryId }
    if (tag !== undefined || !Array.isArray(tagIds) || tagIds.length > 10 ||
        !tagIds.every(validId) || new Set(tagIds).size !== tagIds.length) throw invalid()
    const [first, ...others] = tagIds
    return { categoryId, tagIds: tagIds.length ? [first, ...others.sort((a, b) => a - b)] : [] }
}

export const classificationInclude = {
    tag: true,
    category: { select: { id: true, title: true, parentId: true, archivedAt: true, projectId: true } },
    extraTagSet: { select: {
        projectId: true,
        members: {
            select: { tag: { select: { id: true, title: true, projectId: true } } },
            orderBy: { tagId: 'asc' }
        }
    } }
} satisfies Prisma.TransactionInclude

type Classified = Prisma.TransactionGetPayload<{ include: typeof classificationInclude }>

export function classification(row: Classified, projectId: number) {
    const tags: Array<Pick<NonNullable<Classified["tag"]>, "id" | "title" | "projectId">> = row.tag ? [row.tag] : []
    if (row.extraTagSet?.projectId === projectId)
        tags.push(...row.extraTagSet.members.map(member => member.tag))
    return {
        version: row.classificationVersion,
        category: row.category?.projectId === projectId ? categoryView(row.category) : null,
        tags: tags.filter(tag => tag.projectId === projectId).map(({ id, title }) => ({ id, title }))
    }
}
