import type { Prisma, PrismaClient } from '@prisma/client'
import { DirectoryService } from "@services/DirectoryService";


export class MemberRoleRepository {
    constructor(private base: DirectoryService<'memberRole'>, private readonly db: PrismaClient) {}

    assignable(id?: number, tx: Prisma.TransactionClient = this.db) {
        return tx.memberRole.findMany({
            where: { id, name: { not: 'owner' } },
            select: { id: true, name: true, isDefault: true },
            orderBy: { id: 'asc' }
        })
    }

    public async findByFilter(filter: any, include: any = {}) {
        const data = await this.base.getFirstByFields(filter, include);
        if (!data) return null;
        return data;
    }
}
