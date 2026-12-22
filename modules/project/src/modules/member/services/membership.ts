import { AlreadyExistError, NotCreatedError, NotDeletedError, NotFoundError, NotUpdatedError } from "@common/errors";
import { UserEntity } from "../../../../../user/src/modules/user/entities/User";
import { ProjectService } from "../../project/services";
import { MembershipRepository } from "../repositories/membership";
import { CacheService } from "@services/CacheService";
import { MemberRoleService } from "./role";
import type { Transactions } from '../../../../../../src/repositories/transactions'
import type { PreferenceRepository } from '../../../../../assistant/repository'
import { CRUD } from "../../../interfaces/Crud";

export class MembershipService extends CRUD{

    constructor(
        private repo: MembershipRepository,
        private projectService: ProjectService,
        private memberRoleService: MemberRoleService,
        private cache: CacheService,
        private readonly transactions: Transactions,
        private readonly preferences: PreferenceRepository
    ) {
        super()
    };

    public async getById(id: number, actor?: UserEntity, projectId?: number) {
        if (actor) {
            if (!projectId) throw new NotFoundError("PROJECT")
            await this.projectService.authorize(projectId, actor, "member:read")
        }
        if (!id) throw new NotFoundError("MEMBER")
        const member = await this.repo.findById(id, projectId);
        if(!member) throw new NotFoundError("MEMBER");
        return member;
    }

    public async getByProject(projectId: number, user: UserEntity) {
        await this.projectService.authorize(projectId, user, 'member:read');

        const members = await this.repo.findByProjectId(projectId);
        return members.map(i => i.response())
    }

    public async getByUser(user: UserEntity) {
        const member = await this.repo.findByFilter({userId: user.getId()});
        if(!member) throw new NotFoundError("MEMBER");
        return member;
    }

    public async getWithPagination(parameters: any) {
        const members = await this.repo.findWithPagination(parameters);
        return members;
    }

    public async create(user: UserEntity, data: any, projectId: number) {
        const exist = await this.repo.findByFilter({projectId, userId: user.getId()})
        if(exist) {
            if(!exist.getIsDeleted()) throw new AlreadyExistError('MEMBER');

            const updateData = {
                roleId: (await this.memberRoleService.getDefault()).id,
                isDeleted: false
            }

            const updated = await this.repo.update(exist.getId(), updateData);
            if(!updated) throw new NotCreatedError('MEMBER');

            await this.cache.del(`project:${projectId}`);

            return updated;
        };

        const defaultRole = await this.memberRoleService.getDefault();

        const member = await this.repo.create({
            projectId,
            userId: user.getId(),
            roleId: defaultRole.id
        })
        if(!member) throw new NotCreatedError('MEMBER');

        await this.cache.del(`project:${projectId}`);

        const detail = await this.getById(member.getId());
        return detail;
    }

    async roles(projectId: number, user: UserEntity) {
        await this.projectService.authorize(projectId, user, 'member:update')
        return this.memberRoleService.assignable()
    }

    public async update(memberId: number, user: UserEntity, data: { roleId: number }, projectId: number) {
        await this.projectService.authorize(projectId, user, 'member:update');

        const member = await this.repo.findByFilter({id: memberId, projectId});
        if(!member) throw new  NotFoundError("MEMBER");

        if (member.getIsDeleted()) throw new NotFoundError('MEMBER')
        await this.memberRoleService.requireAssignable(data.roleId)
        const updated = member.update(data);

        const res = await this.repo.update(memberId, updated);
        if(!res) throw new NotUpdatedError("MEMBER");
        
        await this.cache.del(`project:${projectId}`);
        
        const detail = await this.getById(res.getId());
        return detail;
    }
    
    public async delete(memberId: number, user: UserEntity, projectId: number, ) {
        await this.projectService.authorize(projectId, user, 'member:delete');

        const member = await this.repo.findByFilter({id: memberId, projectId});
        if(!member) throw new  NotFoundError("MEMBER");

        const deleteData = {
            isDeleted: true
        }

        const deleted = await this.transactions.run(async tx => {
            const result = await this.repo.softDelete(tx, memberId, projectId, deleteData)
            if (!result) throw new NotDeletedError('MEMBER')
            await this.preferences.revoke(tx, { userId: result.response().userId, projectId })
            return result
        })

        await this.cache.del(`project:${projectId}`);

        return deleted;
    }
}
