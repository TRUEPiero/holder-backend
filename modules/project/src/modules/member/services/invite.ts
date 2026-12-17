import { AppError } from '@common/errors'
import { MailService } from '../../../../../user/src/lib/mail'
import { Confirmations } from '../../../../../user/src/common/services/confirmation'
import { UserService } from '../../../../../user/src/modules/user/services'
import { UserEntity } from '../../../../../user/src/modules/user/entities/User'
import { ProjectService } from '../../project/services'
import { MembershipService } from './membership'

export class ProjectInviteService {
    constructor(private codes: Confirmations, private users: UserService,
        private members: MembershipService, private projects: ProjectService, private mail: MailService) {}

    async sendInviteToUser(projectId: number, email: string, user: UserEntity) {
        await this.projects.authorize(projectId, user, 'member:invite')
        await this.users.getUserByEmail(email)
        return this.codes.issue({ purpose: 'invite', address: email, projectId }, 'user:' + user.getId(),
            code => this.mail.send(email, 'Приглашение в проект Holder №' + projectId, code), user.getId())
    }

    async acceptInvite(projectId: number, code: string, user: UserEntity) {
        const userId = user.getId()
        const member = await this.codes.consume({ purpose: 'invite', address: user.getEmail(), projectId }, code,
            async (tx, inviterId) => {
                const inviter = await this.users.getById(inviterId)
                await this.projects.authorize(projectId, inviter, 'member:invite')
                const where = { projectId_userId: { projectId, userId } }
                const current = await tx.projectMember.findUnique({ where })
                if (current && !current.isDeleted) throw new AppError('ALREADY_MEMBER', 409)
                const role = await tx.memberRole.findUniqueOrThrow({ where: { name: 'viewer' } })
                return tx.projectMember.upsert({
                    where, create: { projectId, userId, roleId: role.id },
                    update: { isDeleted: false, roleId: role.id }
                })
            })
        return this.members.getById(member.id)
    }
}
