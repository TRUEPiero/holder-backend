import { BaseService } from "@services/BaseService";
import { TransactionTagEntity } from "../entities/Tag";
import { TransactionTag } from "@prisma/client";

export class TransactionTagRepository {
    constructor(
        private base: BaseService<'transactionTag'>
    ) { }

    public async findByProject(projectId: number) {
        const filter = {
            projectId,
            transactions: {
                some: {
                    cashbox: {
                        projectId
                    }
                }
            }
        }

        const data = await this.base.getByFields(filter, {});
        return data.map((t: TransactionTag) => new TransactionTagEntity(t))
    }

    public async findByFields(fields: import('@prisma/client').Prisma.TransactionTagWhereInput, include?: import('@prisma/client').Prisma.TransactionTagInclude) {
        const data = await this.base.getByFields(fields, include);
        return data.map((t: TransactionTag) => new TransactionTagEntity(t))
    }
}
