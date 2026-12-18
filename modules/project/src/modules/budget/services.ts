import type { Transactions } from '../../../../../src/repositories/transactions'
import type { BudgetNotificationService } from '../budget-notifications/service'
import { budgetInsights } from './insights'
import type { ReportRepository } from '../transaction/repositories/report'
import { BudgetEntity } from './entities/Budget'
import type { BudgetAccountRepository } from './repositories/accounts'
import { AlreadyExistError, InvalidFieldError, NotFoundError } from "@common/errors";
import { UserEntity } from "../../../../user/src/modules/user/entities/User";
import { BudgetRepository } from "./repository";
import { ProjectService } from "../project/services";
import type { createBody, updateData } from "./types";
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
        
        const { title, description, amount, startDate, endDate } = data
        if (startDate >= endDate) throw new InvalidFieldError('DATE')
        const conflict = () => new AlreadyExistError('BUDGET')
        const row = await this.transactions.serializable(conflict, async tx => {
            if (!await this.accounts.active(projectId, cashboxId, tx)) throw new NotFoundError('CASHBOX')
            if (await this.repo.overlap(tx, cashboxId, startDate, endDate)) throw conflict()
            return this.repo.create(tx, {
                title: title ?? '', description: description ?? '', cashboxId,
                amount: new Money(amount).get(), startDate, endDate
            })
        })
        const budget = new BudgetEntity({ ...row, title: row.title ?? '', description: row.description ?? '' })
        return this.summary(projectId, budget, new Date())
    }

    public async update(id: number, user: UserEntity, data: updateData, cashboxId: number, projectId: number) {
        await this.projectService.authorize(projectId, user, ['cashbox:read', 'budget:update'], 'all')

        const conflict = () => new AlreadyExistError('BUDGET')
        const updated = await this.transactions.serializable(conflict, async tx => {
            const current = await this.repo.current(tx, projectId, cashboxId, id)
            if (!current) throw new NotFoundError('BUDGET')
            const start = data.startDate ?? current.startDate
            const end = data.endDate ?? current.endDate
            if (start >= end) throw new InvalidFieldError('DATE')
            if (data.startDate || data.endDate || data.isActive === true) {
                if (current.run && (start < current.run.periodStart || end > current.run.periodEnd)) throw conflict()
                if (current.schedules.some(s => start < s.anchor || end >= s.firstStart)) throw conflict()
                if (await this.repo.overlap(tx, cashboxId, start, end, id)) throw conflict()
            }
            const now = new Date()
            const finishedAt = data.isActive === false && current.isActive && now < end ? now :
                data.isActive === true ? null : undefined
            const { title, description, startDate, endDate, isActive, amount } = data
            const row = await this.repo.update(tx, projectId, cashboxId, id, {
                title, description, startDate, endDate, isActive, finishedAt,
                amount: amount === undefined ? undefined : new Money(String(amount)).get()
            })
            await this.alerts.check(tx, { projectId, kind: 'cashbox', budgetId: id })
            return row
        })

        return this.summary(projectId, updated, new Date())
    }
}
