import type { Prisma } from '@prisma/client'
import { projectDefaults, type ProfileKey } from './preferences'

type Tx = Prisma.TransactionClient

export const revokeChannel = {
    recipient: null, weeklyEnabled: false, urgentTypes: [], revision: { increment: 1 }
}

export class PreferenceRepository {
    project(tx: Tx, key: ProfileKey) {
        return tx.assistantProjectPreference.findUnique({ where: { userId_projectId: key } })
    }

    personal(tx: Tx, userId: number) {
        return tx.assistantPreference.findUnique({ where: { userId } })
    }

    async save(tx: Tx, key: ProfileKey, revision: number, patch: Prisma.AssistantProjectPreferenceUpdateManyMutationInput) {
        if (revision === 0) {
            await tx.assistantProjectPreference.create({
                data: { ...key, allowedTopics: projectDefaults.allowedTopics,
                    ruleVersion: (await tx.assistantRuleSet.findUnique({ where: { projectId: key.projectId } }))?.activeVersion ?? 0 }
            })
        }
        const result = await tx.assistantProjectPreference.updateMany({
            where: { ...key, revision: revision || 1 },
            data: { ...patch, revision: revision + 1 }
        })
        return result.count === 1
    }

    revoke(tx: Tx, key: ProfileKey) {
        return tx.assistantProjectPreference.deleteMany({ where: key })
    }
}
