import { BotContext } from "../../core/context";
import { container } from "../../../containers";
import { EntityService } from "../../interfaces/entity.service";
import { MoneyTransfer } from "../../interfaces/money-transfer";
import { TransactionTypes } from "../../types";

type CreateData = {
    amount: string | number,
    type: TransactionTypes,
    itemId?: number,
    description: string,
    requisites?: string
}

const { transactionService, transferService, userService } = container;

const transactionServiveTg: EntityService<'transaction'> & MoneyTransfer = {
    baseService: transactionService,
    userService: userService,
    transferService: transferService,

    async getItem(ctx) {
        const id = ctx.session.transaction_id;

        const user = await userService.getById(ctx.session.user_id)
        await container.projectService.authorize(ctx.session.project_id, user, 'transaction:read')
        return this.baseService.getById(id, ctx.session.cashbox_id, ctx.session.project_id)
    },
    async getList(filter, ctx) {
        const user = await userService.getById(ctx.session.user_id)
        await container.projectService.authorize(ctx.session.project_id, user, 'transaction:read')
        await container.cashboxService.getById(ctx.session.cashbox_id, user, ctx.session.project_id)
        filter.fieldFilter = { ...filter.fieldFilter, cashboxId: ctx.session.cashbox_id, cashbox: { projectId: ctx.session.project_id } }
        return this.baseService.getWithPagination(filter)
    },
    async create(ctx: BotContext) {

    },
    async update(ctx: BotContext) {

    },
    async delete(ctx: BotContext) {
        const project_id = ctx.session.project_id
        const cashbox_id = ctx.session.cashbox_id;
        const transaction_id = ctx.session.transaction_id;
        const user = await this.userService.getById(ctx.session.user_id);

        return await transferService.cancelTransaction(transaction_id, user, cashbox_id, project_id, 'tg-cancel-' + transaction_id);
    },
    async moneyTransfer(ctx) {
        const createData: CreateData = ctx.session.entityData;

        const user = await this.userService.getById(ctx.session.user_id);
        const projectId = ctx.session.project_id;
        const [current, linked] = this.getCorrectCashboxes(ctx, createData);

        const key = ctx.update ? 'tg-' + ctx.from?.id + '-' + ctx.update.update_id : undefined
        const data = { amount: createData.amount, description: createData.description }
        if (linked !== undefined) {
            return this.transferService.transferMoneyBetweenCashbox(projectId, current, { ...data, to: linked }, user, key)
        }
        return this.transferService.transferWithExternal(projectId, current, { ...data, type: createData.type }, user, key)
    },
    getCorrectCashboxes(ctx, data) {
        const type = data.type;
        const cashboxId = ctx.session.cashbox_id;

        if (type === 'income') {
            if (data.itemId) {
                return [data.itemId, cashboxId];
            }

            return [cashboxId, undefined]
        }

        return [cashboxId, data.itemId];
    },
}

export {
    transactionServiveTg
}
