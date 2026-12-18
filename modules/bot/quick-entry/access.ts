import db from '@common/prisma'
import { AccessDeniedError } from '@common/errors'
import { container } from '../../containers'
import type { Owner } from './store'

export async function actor(owner: Owner) {
    const user = await container.userService.getTelegramUser({ telegramId: String(owner.senderId) })
    if (!user || user.getId() !== owner.userId || user.getTelegramId() !== String(owner.senderId))
        throw new AccessDeniedError()
    return user
}

export async function authorize(owner: Owner, projectId: number) {
    const user = await actor(owner)
    const project = await container.projectService.authorize(projectId, user, [
        'project:read', 'cashbox:read', 'transaction:create'
    ])
    return { project, user }
}

const pageSize = 8
const fields = { id: true, title: true }

export async function projectChoices(owner: Owner, after: number) {
    const user = await actor(owner)
    const userId = user.getId()
    const required = [
        { entity: 'project', setting: 'read' },
        { entity: 'cashbox', setting: 'read' },
        { entity: 'transaction', setting: 'create' }
    ] as const
    return db.project.findMany({
        where: {
            id: { gt: after }, archivedAt: null,
            OR: [
                { ownerId: userId },
                { members: { some: { userId, isDeleted: false, role: { name: 'owner' } } } },
                { members: { some: {
                    userId, isDeleted: false,
                    role: { AND: required.map(permission => ({ permissions: { some: { permission } } })) }
                } } }
            ]
        },
        select: fields, orderBy: { id: 'asc' }, take: pageSize + 1
    })
}

export async function accountChoices(owner: Owner, projectId: number, after: number) {
    await authorize(owner, projectId)
    return db.cashbox.findMany({
        where: { projectId, archivedAt: null, id: { gt: after } },
        select: fields, orderBy: { id: 'asc' }, take: pageSize + 1
    })
}

export function openAccount(projectId: number, id: number) {
    return db.cashbox.findFirst({ where: { projectId, id, archivedAt: null }, select: fields })
}

export { pageSize }
