import { UserEntity } from "../../../../../user/src/modules/user/entities/User";
import { ProjectService } from "../../project/services";
import { TransactionTagRepository } from "../repositories/tag";

export class TransactionTagService {
    constructor(
        private repo: TransactionTagRepository,
        private projectService: ProjectService
    ) {}

    public async getByProject(projectId: number, user: UserEntity) {
        await this.projectService.authorize(projectId, user, 'transaction:read');

        const tags = await this.repo.findByProject(projectId);
        return tags.map(i => i.response());
    }   

    public async getByCashbox(projectId: number, cashboxId: number, user: UserEntity) {
        await this.projectService.authorize(projectId, user, 'transaction:read');
        
        const fields = {
            projectId,
            transactions: {
                some: {
                    AND: [
                        {cashboxId},
                        {cashbox: {
                            projectId
                        }},
                    ]
                }
            }
        };

        const include = {transactions: { where: {cashboxId} }};

        const finded = await this.repo.findByFields(fields, include);

        return finded.map(i => i.response());
    }
    
}
