import type { BotContext } from '../core/context'
import { InlineKeyboard } from "grammy";
import { CommonKeyboard } from "./common";

export class MenuKeyboard {
    static mainMenu() {
        return new InlineKeyboard()
            .text('Список проектов','project_page_1')

    }

    static projectMenu(ctx: BotContext) {
        return new InlineKeyboard()
            .text(ctx.t('pm-accounts'), 'cashbox_page_1')
            .text(ctx.t('pm-budgets'), 'budgets:' + ctx.session.project_id).row()
            .text(ctx.t('as-title'), 'asst:' + ctx.session.project_id + ':open').row()
            .text(ctx.t('fav-title'), 'fav:open')
            .text(ctx.t('pm-summary'), 'daily:' + ctx.session.project_id).row()
            .text(ctx.t('pm-back'), 'back')
            .text(ctx.t('pm-settings'), 'project_settings')
    }

    static budgets(ctx: BotContext) {
        const id = ctx.session.project_id
        return new InlineKeyboard()
            .text(ctx.t('cb-title'), 'cb:' + id + ':0').row()
            .text(ctx.t('ba-title'), 'ba:open:' + id).row()
            .text(ctx.t('rb-title'), 'rb:open:' + id).row()
            .text(ctx.t('ba-back'), 'project_' + id)
    }

    static cashboxMenu() {
        return new InlineKeyboard()
            .text('Пополнить', 'cashbox_transaction_income')
            .text('Перевести', 'cashbox_transaction_expense')
            .row()
            .text('История операций', 'transaction_page_1')
            .text('Настройки', `cashbox_settings`)
            .row()
            .text('Удалить', `cashbox_delete`)
            .append(CommonKeyboard.back())
    }

    static transactionMenu() {
        return new InlineKeyboard()
            .text('Отменить', 'transaction_delete')
            .row()
            .append(CommonKeyboard.back())
    }

    static memberMenu() {
        return new InlineKeyboard()
            .append(CommonKeyboard.back())
    }

    static memberInvite() {
        return new InlineKeyboard()
            .text('Пригласить пользователя', 'member_invite')
            .row()
    }
}
