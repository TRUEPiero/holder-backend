import type { EntryRepository } from './repository'
import type { UserService } from '../../user/src/modules/user/services'
import type { ProjectService } from '../../project/src/modules/project/services'
import { AccessDeniedError } from '@common/errors'
import type { Owner } from './store'

export class EntryAccess {
    constructor(
        private readonly repo: EntryRepository,
        private readonly users: UserService,
        private readonly projects: ProjectService
    ) {}

    async actor(owner: Owner) {
        const user = await this.users.getTelegramUser({ telegramId: String(owner.senderId) })
        if (!user || user.getId() !== owner.userId || user.getTelegramId() !== String(owner.senderId))
            throw new AccessDeniedError()
        return user
    }

    async authorize(owner: Owner, projectId: number) {
        const user = await this.actor(owner)
        const project = await this.projects.authorize(projectId, user, [
            'project:read', 'cashbox:read', 'transaction:create'
        ])
        return { project, user }
    }

    async projectChoices(owner: Owner, after: number) {
        const user = await this.actor(owner)
        const userId = user.getId()
        return this.repo.projects(userId, after)
    }

    async accountChoices(owner: Owner, projectId: number, after: number) {
        await this.authorize(owner, projectId)
        return this.repo.accounts(projectId, after)
    }

    openAccount(projectId: number, id: number) {
        return this.repo.account(projectId, id)
    }
}
