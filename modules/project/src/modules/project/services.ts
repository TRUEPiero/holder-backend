import { PaginationParam } from "@shared-types/index";
import { UserEntity } from "../../../../user/src/modules/user/entities/User";
import { ProjectRepository } from "./repositories/project";
import { SettingsOwner } from "../../interfaces/SettingsOwner";
import { SettingTargets } from "@shared-types/index";
import { CacheService } from "@services/CacheService";
import { ProjectEntity } from "./entities/Project";
import { InvalidFieldError, NotCreatedError, NotDeletedError, NotFoundError, NotUpdatedError } from "@common/errors";
import { authorizeMode, ProjectPermission, ProjectPolicy } from "../../policies/project.policy";
import { CRUD } from "../../interfaces/Crud";
import { PaginationResult } from "./types";

export class ProjectService extends CRUD implements SettingsOwner{

    constructor(
        private repo: ProjectRepository,
        private cache: CacheService
    ) {
        super()
    }

    public async authorize(
        projectId: number,
        user: UserEntity,
        permission: ProjectPermission | ProjectPermission[],
        mode: authorizeMode = 'all'
    ) {
        const project = await this.getById(projectId);

        ProjectPolicy.authorize(project, user, permission, mode);

        return project;
    }

    public async getById(id: number, actor?: UserEntity): Promise<ProjectEntity> {
        if (!id) throw new InvalidFieldError('ID')
        // Cached membership cannot authorize a request after role revocation.
        const project = await this.repo.findDetailed(id)
        if (!project) throw new NotFoundError('PROJECT')
        if (actor) ProjectPolicy.authorize(project, actor, 'settings:read')
        return project
    }

    public async getByUser(user: UserEntity, page: number = 1, limit: number = 20) {
        const userId = user.getId()
        const filter = {
            OR: [
                {ownerId: userId},
                {members: {
                    some: {
                        userId, isDeleted: false
                    }
                }}
            ]
        };
        const include = { cashboxes: { where: { archivedAt: null } } };

        const params: PaginationParam = {
            page,
            limit,
            fieldFilter: filter,
            include: include
        };

        const projects = await this.getWithPagination(params);

        return {
            items: projects.items.map(project => project.response()),
            pagination: projects.pagination
        }
    }

    public async getWithPagination(parameters: PaginationParam) {
        return await this.repo.findWithPagination(parameters);
    }

    public async create(user: UserEntity, body: any) {
        const createData = { 
            owner: user.getId(), 
            ...body,
        };

        const created = await this.repo.create(createData);
        if(!created) throw new NotCreatedError('PROJECT');
        return created;
    }

    public async update(id: number, user: UserEntity, data: any) {
        const project = await this.authorize(id, user, 'project:update');

        const updated = project.update(data);

        const res = await this.repo.update(id, updated);
        if(!res) throw new NotUpdatedError('PROJECT');

        await this.cache.del(`project:${id}`)

        return res
    }

    public async delete(id: number, user: UserEntity) {
        await this.authorize(id, user, 'project:delete');

        const deleted = await this.repo.delete(id);
        if(!deleted) throw new NotDeletedError('PROJECT');

        await this.cache.del(`project:${id}`)

        return deleted;
    }

    public getSettingTarget(): SettingTargets {
        return 'project'
    }
}
