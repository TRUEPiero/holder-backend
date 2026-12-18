import type { Prisma } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { categoryView } from './catalog'
import { conflict, invalid } from './transaction'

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

type Tx = Pick<Prisma.TransactionClient, 'category' | 'transactionTag' | 'tagSet' | 'tagSetMember'>

async function extraSet(tx: Tx, projectId: number, ids: number[]) {
    if (!ids.length) return null
    const key = ids.join(',')
    const set = await tx.tagSet.upsert({
        where: { projectId_key: { projectId, key } },
        create: { projectId, key }, update: { key }, select: { id: true }
    })
    await tx.tagSetMember.createMany({
        data: ids.map(tagId => ({ projectId, setId: set.id, tagId })), skipDuplicates: true
    })
    return set.id
}

export async function resolveSelection(tx: Tx, projectId: number, { categoryId, tagIds }: Selection) {
    if (categoryId != null) {
        const category = await tx.category.findFirst({ where: { id: categoryId, projectId } })
        if (!category) throw new NotFoundError('CATEGORY')
        if (category.archivedAt) throw conflict()
    }
    const category = categoryId === undefined ? {} : { categoryId }
    if (tagIds === undefined) return category
    if (tagIds.length) {
        const count = await tx.transactionTag.count({ where: { projectId, id: { in: tagIds } } })
        if (count !== tagIds.length) throw new NotFoundError('TAG')
    }
    return { ...category, tagId: tagIds[0] ?? null, extraTagSetId: await extraSet(tx, projectId, tagIds.slice(1)) }
}

export const classificationInclude = {
    tag: true,
    category: true,
    extraTagSet: { include: { members: { include: { tag: true }, orderBy: { tagId: 'asc' } } } }
} satisfies Prisma.TransactionInclude

type Classified = Prisma.TransactionGetPayload<{ include: typeof classificationInclude }>

export function classification(row: Classified, projectId: number) {
    const tags = row.tag ? [row.tag] : []
    if (row.extraTagSet?.projectId === projectId)
        tags.push(...row.extraTagSet.members.map(member => member.tag))
    return {
        version: row.classificationVersion,
        category: row.category?.projectId === projectId ? categoryView(row.category) : null,
        tags: tags.filter(tag => tag.projectId === projectId).map(({ id, title }) => ({ id, title }))
    }
}
