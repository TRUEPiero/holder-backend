import { ProjectPolicy } from '../../../policies/project.policy'
import type { HistoryRepository } from '../repositories/history'
import { PaginationParam } from "@shared-types/index";
import { ProjectService } from "../../project/services";
import { TransactionRepository } from "../repositories/transaction";
import { Query } from "../types";
import { AppError, InvalidFieldError, NotFoundError } from "@common/errors";
import { UserEntity } from "../../../../../user/src/modules/user/entities/User";
import type { ReportRepository } from '../repositories/report'
import { CacheService } from "@services/CacheService";

function checkPeriod({ start, end }: Query) {
    if (start && end && start > end) {
        throw new AppError('VALIDATION_ERROR', 422, 'Start date must not be after end date')
    }
}

export class TransactionService {

    constructor(
        private repo: TransactionRepository,
        private projectService: ProjectService,
        private cache: CacheService,
        private readonly reports: ReportRepository,
        private readonly entries: HistoryRepository
    ) {}

    public async getById(id: number, cashboxId: number, projectId: number) {
        if(!id || !cashboxId || !projectId) throw new InvalidFieldError('ID');
        
        const [transaction] = await this.repo.findByFilter({ id, cashboxId, cashbox: { projectId } });
        if (!transaction) throw new NotFoundError("TRANSACTION");
        return transaction;
    }

    public async getGroupedByTags(projectId: number, cashboxId: number, query: Query, user: UserEntity) {
        await this.projectService.authorize(projectId, user, 'transaction:read');
        checkPeriod(query)
        
        return this.reports.grouped(projectId, cashboxId, query);
    }

    public async getByFilter(projectId: number, cashboxId: number, query: Query, user: UserEntity) {
        const project = await this.projectService.authorize(projectId, user, ['project:read','cashbox:read','transaction:read'])
        checkPeriod(query)
        return this.entries.history(projectId, cashboxId, query, ProjectPolicy.can(project, user, 'transaction:create', 'all'))
    }

    public async getWithPagination(parameters: PaginationParam) {
        const transactions = await this.repo.findWithPagination(parameters);
        return transactions;
    }

}
