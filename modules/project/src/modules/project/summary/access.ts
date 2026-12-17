import type { Prisma } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { ProjectPolicy } from '../../../policies/project.policy'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { SummaryFilter } from './contract'

export async function authorizeSummary(tx: Prisma.TransactionClient, actor: UserEntity, filter: SummaryFilter) {
    const { projectId, cashboxIds } = filter
    const project = await tx.project.findFirst({
        where: { id: projectId, archivedAt: null },
        select: {
            ownerId: true,
            members: {
                where: { userId: actor.getId(), isDeleted: false },
                select: {
                    userId: true,
                    role: { select: {
                        name: true,
                        permissions: { select: { permission: true } }
                    } }
                }
            }
        }
    })
    if (!project) throw new NotFoundError('PROJECT')

    const access = {
        getOwner: () => project.ownerId,
        getMembers: () => project.members.map(({ userId, role }) => ({
            userId,
            role: {
                name: role.name,
                permissions: role.permissions.map(({ permission }) => permission.entity + ':' + permission.setting)
            }
        }))
    }
    ProjectPolicy.authorize(access, actor, ['project:read', 'cashbox:read', 'transaction:read'])

    // Check ownership before excluding accounts that were closed on the requested date.
    if (cashboxIds) {
        const count = await tx.cashbox.count({ where: { projectId, id: { in: cashboxIds } } })
        if (count !== cashboxIds.length) throw new NotFoundError('CASHBOX')
    }
}
