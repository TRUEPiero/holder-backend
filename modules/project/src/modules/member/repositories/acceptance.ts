import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient
type MembershipKey = { projectId_userId: { projectId: number, userId: number } }

export class AcceptanceRepository {
    membership(tx: Tx, where: MembershipKey) {
        return tx.projectMember.findUnique({ where })
    }

    viewer(tx: Tx) {
        return tx.memberRole.findUniqueOrThrow({ where: { name: 'viewer' } })
    }

    accept(tx: Tx, where: MembershipKey, projectId: number, userId: number, role: { id: number }) {
        return tx.projectMember.upsert({
            where, create: { projectId, userId, roleId: role.id },
            update: { isDeleted: false, roleId: role.id }
        })
    }
}
