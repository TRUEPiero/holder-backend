import type { Prisma } from '@prisma/client'
import { AppError } from '@common/errors'
import type { SummaryAccess } from '../project/src/modules/project/summary/access'
import { personalDefaults, projectDefaults, type ProfileKey } from './preferences'
import type { PreferenceRepository } from './repository'

type Tx = Prisma.TransactionClient
type Actor = { getId(): number }

export class AssistantPreferences {
    constructor(
        private readonly access: SummaryAccess,
        private readonly repo: PreferenceRepository
    ) {}

    async read(tx: Tx, actor: Actor, projectId: number) {
        await this.access.authorize(tx, actor, { projectId })
        const userId = actor.getId()
        const personal = await this.repo.personal(tx, userId) ?? personalDefaults
        const project = await this.repo.project(tx, { userId, projectId }) ?? { ...projectDefaults, id: null }
        return { personal, project }
    }

    async requireEnabled(tx: Tx, key: ProfileKey) {
        const profile = await this.read(tx, { getId: () => key.userId }, key.projectId)
        if (!profile.project.enabled || profile.project.id === null) throw new AppError('ASSISTANT_DISABLED', 409, 'Assistant disabled')
        return { personal: profile.personal, project: profile.project }
    }
}
