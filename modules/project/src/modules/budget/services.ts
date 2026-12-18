import type { Transactions } from '../../../../../src/repositories/transactions'
import type { BudgetNotificationService } from '../budget-notifications/service'
import { budgetInsights } from './insights'
import type { ReportRepository } from '../transaction/repositories/report'
import type { BudgetEntity } from './entities/Budget'
import type { BudgetAccountRepository } from './repositories/accounts'
import { AlreadyExistError, InvalidFieldError, NotCreatedError, NotFoundError } from "@common/errors";
import { UserEntity } from "../../../../user/src/modules/user/entities/User";
import { BudgetRepository } from "./repository";
import { ProjectService } from "../project/services";
import { createBody, createData, updateData } from "./types";
import { Money } from '../cashbox/entities/Money'

export class BudgetService {
    constructor (
        private repo: BudgetRepository,
        private projectService: ProjectService,
        private readonly accounts: BudgetAccountRepository,
        private readonly reports: ReportRepository,
        private readonly transactions: Transactions,
        private readonly alerts: BudgetNotificationService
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

    private async summary(projectId: number, budget: BudgetEntity, now: Date) {
        const data = budget.response()
        const spendingTotals = await this.reports.spending(projectId, data.cashboxId, data.startDate, data.endDate, data.amount)
        const totals = { amount: data.amount.toFixed(), ...spendingTotals }
        return { ...data, ...totals, ...budgetInsights(data, totals, now) }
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

        const budget = await this.repo.findFirst(filter)
        return budget ? this.summary(projectId, budget, now) : null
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
        
        if (!await this.accounts.active(projectId, cashboxId))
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

        return this.summary(projectId, budget, new Date())
    }

    public async update(id: number, user: UserEntity, data: updateData, cashboxId: number, projectId: number) {
        await this.projectService.authorize(projectId, user, ['cashbox:read', 'budget:update'], 'all')

        await this.accounts.requireActive(projectId, cashboxId)
        await this.getById(id, user, cashboxId, projectId)
        const { title, description, startDate, endDate, isActive, amount } = data
        const updateData = { title, description, startDate, endDate, isActive,
            amount: amount === undefined ? undefined : new Money(String(amount)).get() }

        const updated = await this.transactions.run(async tx => {
            const row = await this.repo.update(tx, projectId, cashboxId, id, updateData)
            await this.alerts.check(tx, { projectId, kind: 'cashbox', budgetId: id })
            return row
        })

        return this.summary(projectId, updated, new Date())
    }
}
