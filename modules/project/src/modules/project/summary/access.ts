import type { SummaryAccessRepository } from './repositories/access'
import type { Prisma } from '@prisma/client'
import { NotFoundError } from '@common/errors'
import { ProjectPolicy } from '../../../policies/project.policy'
import type { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import type { SummaryFilter } from './contract'

export class SummaryAccess {
    constructor(private readonly repo: SummaryAccessRepository) {}

    async manageRules(tx: Prisma.TransactionClient, actor: Pick<UserEntity, 'getId'>, projectId: number) {
        const access = await this.permissions(tx, actor, projectId)
        ProjectPolicy.authorize(access, actor, 'settings:update')
    }

    async authorize(tx: Prisma.TransactionClient, actor: Pick<UserEntity, 'getId'>,
        filter: SummaryFilter | { projectId: number, cashboxIds?: never },
        write?: 'budget:create' | 'budget:update' | ('budget:create' | 'budget:update')[]) {
        const { projectId, cashboxIds } = filter
        const access = await this.permissions(tx, actor, projectId)
        ProjectPolicy.authorize(access, actor, ['project:read', 'cashbox:read', 'transaction:read'])
        if (write) ProjectPolicy.authorize(access, actor, write)
        if (cashboxIds) {
            const count = await this.repo.countAccounts(tx, projectId, cashboxIds)
            if (count !== cashboxIds.length) throw new NotFoundError('CASHBOX')
        }
        return ProjectPolicy.can(access, actor, 'transaction:create', 'all')
    }

    private async permissions(tx: Prisma.TransactionClient, actor: Pick<UserEntity, 'getId'>, projectId: number) {
        const project = await this.repo.project(tx, projectId, actor.getId())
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
        return access
    }
}
