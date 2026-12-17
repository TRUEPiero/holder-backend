import { spending } from '../transaction/repositories/report'
import type { BudgetEntity } from './entities/Budget'
import db from '@common/prisma'
import { AlreadyExistError, InvalidFieldError, NotCreatedError, NotFoundError, NotUpdatedError } from "@common/errors";
import { UserEntity } from "../../../../user/src/modules/user/entities/User";
import { BudgetRepository } from "./repository";
import { ProjectService } from "../project/services";
import { createBody, createData, updateData } from "./types";
import { Money } from '../cashbox/entities/Money'

export class BudgetService {
    constructor (
        private repo: BudgetRepository,
        private projectService: ProjectService
    ) {}

    public async getById(id: number, user: UserEntity, cashboxId: number, projectId: number) {
        await this.projectService.authorize(projectId, user, 'cashbox:read')

        const filter = {
            id,
            cashboxId,
            cashbox: {
                projectId
            },
        }

        const budget = await this.repo.findDetailed(filter);
        if(!budget) throw new NotFoundError("BUDGET");

        return budget;
    }

    async summary(projectId: number, cashboxId: number, budget: BudgetEntity) {
        const data = budget.response()
        const totals = await spending(projectId, cashboxId, data.startDate, data.endDate, data.amount)
        return { ...data, amount: data.amount.toFixed(), ...totals }
    }

    public async getActive(cashboxId: number, user: UserEntity, projectId: number) {
        await this.projectService.authorize(projectId, user, 'cashbox:read')

        const now = new Date();

        const filter = {
            cashboxId,
            cashbox: {
                projectId
            },
            isActive: true,
            startDate: { lte: now },
            endDate: { gte: now }
        }

        return await this.repo.findFirst(filter);
    }

    public async getHistory(cashboxId: number, user: UserEntity, projectId: number) {
        await this.projectService.authorize(projectId, user, 'cashbox:read')
        
        const filter = {
            cashboxId,
            cashbox: {
                projectId
            }
        }
        const orderBy = {
            startDate: 'desc'
        }

        const budgets = await this.repo.findByFilter(filter, {}, orderBy);

        return budgets.map(i => i.response())
    }

    public async create(user: UserEntity, data: createBody, cashboxId: number, projectId: number) {
        await this.projectService.authorize(projectId, user, ["cashbox:read", 'budget:create'], "all");
        
        if (!await db.cashbox.findFirst({ where: { id: cashboxId, projectId, archivedAt: null }, select: { id: true } }))
            throw new NotFoundError('CASHBOX')
        const { title, description, amount, startDate, endDate } = data;

        if(startDate.getTime() >= endDate.getTime() ) throw new InvalidFieldError("DATE");

        const filter = {
            cashboxId,
            cashbox: { projectId },
            isActive: true,
            startDate: { lte: endDate },
            endDate: { gte: startDate }
        }

        const exist = await this.repo.findFirst(filter);
        if(exist) throw new AlreadyExistError("BUDGET");

        const createData: createData = {
            title: title || "",
            description: description || "",
            cashboxId,
            amount: new Money(amount).get(),
            startDate: new Date(startDate),
            endDate: new Date(endDate),
            isActive: true
        }
        
        const budget = await this.repo.create(createData);
        if(!budget) throw new NotCreatedError("BUDGET");

        return budget;
    }

    public async update(id: number, user: UserEntity, data: updateData, cashboxId: number, projectId: number) {
        await this.projectService.authorize(projectId, user, ['cashbox:read', 'budget:update'], 'all')

        await db.cashbox.findFirstOrThrow({ where: { id: cashboxId, projectId, archivedAt: null } })
        const budget = await this.getById(id, user, cashboxId, projectId);
        const updateData = budget.update(data.amount === undefined ? data : { ...data, amount: new Money(String(data.amount)).get() });

        const updated = await this.repo.update(id, updateData);
        if(!updated) throw new NotUpdatedError("BUDGET");

        return updated;
    }
}
