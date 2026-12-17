import { DirectoryService } from "@services/DirectoryService";
import { ProjectEntity } from "../entities/Project";
import { Project } from "../types";
import { PaginationParam } from "@shared-types/index";

export class ProjectRepository {

    constructor(private base: DirectoryService<"project">) {}

    async findById(id: number): Promise<ProjectEntity | null> {
        const data = await this.base.getById(id);
        if(!data) return null;

        return new ProjectEntity(data);
    }

    async findUserProjects(userId: number): Promise<ProjectEntity[]> {
        const filter = {
            archivedAt: null,
            OR: [
                {ownerId: userId},
                {members: {
                    some: {
                        userId, isDeleted: false
                    }
                }}
            ]
        }

        const include = { cashboxes: { where: { archivedAt: null } } }

        const data = await this.base.getByFields(filter, include);
        return data.map((p: Project) => new ProjectEntity(p));
    }

    async findDetailed(id: number) {
        const data = await this.base.getFirstByFields(
            { id, archivedAt: null },
            {
                members: { 
                    where: { isDeleted: false },
                    include: { user: { select: { id: true, name: true, email: true, status: true, telegram: true, telegramId: true } }, role: {
                        include: {
                            permissions: {
                                include: {
                                    permission: true
                                }
                            }
                        }
                    } } 
                },
                cashboxes: { where: { archivedAt: null } },
                settings: {
                    include: {
                        setting: true
                    }
                }
            }
        );
        if(!data) return null; 

        return new ProjectEntity(data);
    }

    async findWithPagination(parameters: PaginationParam) {
        const paginationData = await this.base.getWithPagination({ ...parameters, fieldFilter: { ...parameters.fieldFilter, archivedAt: null } });
        const { currentPage, totalPages, totalItems, hasNextPage } = paginationData;
        
        const items: ProjectEntity[] = paginationData.items.map((p: Project) => new ProjectEntity(p));
        return {
            items,
            pagination: {
                currentPage, 
                totalPages, 
                totalItems, 
                hasNextPage
            }
        }
    }

    async create(data: any): Promise<ProjectEntity | null> {
        const created = await this.base.createItem(data);
        if(!created) return null;

        return new ProjectEntity(created);
    }

    async update(id: number, data: any): Promise<ProjectEntity | null> {
        const include = {
            settings: {
                include: {setting: true}
            }
        };

        const updated = await this.base.updateItem(id, data, include);
        if(!updated) return null;

        return new ProjectEntity(updated);
    }

    async delete(id: number): Promise<ProjectEntity | null>{
        const deleted = await this.base.updateItem(id, { archivedAt: new Date() });
        if(!deleted) return null;

        return new ProjectEntity(deleted);
    }
}
