import type { Prisma } from '@prisma/client'
import { DirectoryService } from "@services/DirectoryService";
import { MemberEntity } from "../entities/membership";
import { Member, SoftDeleteData } from "../types";

export class MembershipRepository {
    constructor(private base: DirectoryService<'projectMember'>) {}

    
    public async findById(id: number, projectId?: number) {
        const include = {user: { select: { id: true, name: true, status: true, email: true, telegram: true, telegramId: true } }, role: true};
        const data = await this.base.getFirstByFields({id, projectId, isDeleted: false}, include);
        if(!data) return null;

        return new MemberEntity(data);        
    }

    public async findByProjectId(projectId: number) {
        const filter = {
            projectId, isDeleted: false
        };

        const include = {
            user: true,
            role: true
        }

        const data = await this.base.getByFields(filter, include);
        return data.map(i => new MemberEntity(i));
    }

    public async findByFilter(filter: any) {
        const data = await this.base.getFirstByFields(filter);
        if(!data) return null;
        return new MemberEntity(data);
    }

    async findWithPagination(parameters: any) {
        const preparedParam = {
            ...parameters,
            include: {user: { select: { id: true, name: true, status: true, email: true, telegram: true, telegramId: true } }, role: true}
        }

        const paginationData = await this.base.getWithPagination(preparedParam); 
        const { currentPage, totalPages, totalItems, hasNextPage } = paginationData;
        
        const items: MemberEntity[] = paginationData.items.map((p: Member) => new MemberEntity(p));
        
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

    public async create(data: any) {
        const created = await this.base.createItem(data);
        if(!created) return null;
        
        return new MemberEntity(created);
    }

    public async update(id: number, data: any) {
        const updated = await this.base.updateItem(id, data);
        if(!updated) return null;

        return new MemberEntity(updated);
    }

    public async softDelete(tx: Prisma.TransactionClient, id: number, projectId: number, data: SoftDeleteData) {
        const deleted = await tx.projectMember.update({ where: { id, projectId }, data })
        if(!deleted) return null;

        return new MemberEntity(deleted);
    }
}
