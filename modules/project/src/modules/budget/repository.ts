import type { Prisma } from '@prisma/client'
import { DirectoryService } from "@services/DirectoryService";
import { BudgetEntity } from "./entities/Budget";
import { createData, updateDataRepo } from "./types";

export class BudgetRepository {
    constructor(
        private base: DirectoryService<'cashboxBudget'>
    ) { }

    public async findFirst(filter: any): Promise<BudgetEntity | null> {
        const data = await this.base.getFirstByFields(filter);
        if (!data) return null;

        return new BudgetEntity(data);
    }

    public async findDetailed(filter: any): Promise<BudgetEntity | null> {
        const data = await this.base.getFirstByFields(
            filter,
        )

        if (!data) return null;

        return new BudgetEntity(data);
    }

    public async findByFilter(filter: any, include: any = {}, orderBy: any = {}): Promise<BudgetEntity[]> {
        const data = await this.base.getByFields(filter, include, orderBy);
        return data.map(i => new BudgetEntity(i));
    }

    create(tx: Prisma.TransactionClient, data: createData) {
        return tx.cashboxBudget.create({ data })
    }

    overlap(tx: Prisma.TransactionClient, cashboxId: number, startDate: Date, endDate: Date, excludeId?: number) {
        return tx.cashboxBudget.findFirst({
            where: {
                cashboxId, id: excludeId ? { not: excludeId } : undefined,
                startDate: { lte: endDate }, endDate: { gte: startDate },
                OR: [{ isActive: true }, { finishedAt: { gte: startDate } },
                    { finishedAt: null, endDate: { lt: new Date() } }]
            }, select: { id: true }
        })
    }

    current(tx: Prisma.TransactionClient, projectId: number, cashboxId: number, id: number) {
        return tx.cashboxBudget.findFirst({
            where: { id, cashboxId, cashbox: { projectId, archivedAt: null } },
            include: {
                run: { select: { periodStart: true, periodEnd: true } },
                schedules: { select: { anchor: true, firstStart: true } }
            }
        })
    }

    async update(tx: Prisma.TransactionClient, projectId: number, cashboxId: number, id: number,
        data: updateDataRepo & { finishedAt?: Date | null }) {
        const row = await tx.cashboxBudget.update({
            where: { id, cashboxId, cashbox: { projectId, archivedAt: null } }, data
        })
        return new BudgetEntity({ ...row, title: row.title ?? '', description: row.description ?? '' })
    }

    async updateMany(ids: number[], data: updateDataRepo ): Promise<BudgetEntity[]> {
        
        const filter = {
            id: {in: ids}
        }

        const update = await this.base.updateByFields(filter, data);
        return update.map(i => new BudgetEntity(i));
    }
}
