import { MenuKeyboard } from '../../keyboards/menu'
import { projectServiceTg } from '../../entities/project/service'
import { Composer } from "grammy";
import { BotContext } from "../../core/context";
import { historyFor } from '../../../containers/telegram'
import { render } from "../../lib/render";
import { EntityType, Step } from "../../types";

const composer = new Composer<BotContext>();

composer.callbackQuery(/^budgets:(\d+)$/, async ctx => {
    try {
        if (ctx.chat?.type !== 'private' || ctx.session.project_id !== Number(ctx.match[1]))
            return ctx.answerCallbackQuery(ctx.t('cb-error'))
        await projectServiceTg.getItem(ctx)
        await ctx.editMessageText(ctx.t('pm-budgets'), { reply_markup: MenuKeyboard.budgets(ctx) })
        await ctx.answerCallbackQuery()
    } catch {
        await ctx.answerCallbackQuery(ctx.t('cb-error')).catch(() => console.warn('[budgets] callback failed'))
    }
})


composer.callbackQuery(/^(project|cashbox|transaction|member)_(\d+)$/, async(ctx) => {
    const entity = ctx.match[1] as EntityType;
    const id = Number(ctx.match[2]);

    const step: Step = {
        entity, 
        type: 'item',
        id
    }

    await render(ctx, step)
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(project|cashbox|transaction|member)_page_(\d+)$/, async(ctx) => {
    const entity = ctx.match[1] as EntityType
    const id = Number(ctx.match[2]);

    const step: Step = {
        entity, 
        type: 'page',
        id
    }

    await render(ctx, step);
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(project|cashbox)_settings$/, async(ctx) => {
    const entity = ctx.match[1] as EntityType;
    const id = Number(ctx.match[2]);

    const step: Step = {
        entity, 
        type: 'settings',
        id
    }
    await render(ctx, step)
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(project|cashbox)_create$/, async(ctx) => {
    await ctx.scenes.enter('createEntity'); 
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(project|cashbox)_rename$/, async(ctx) => {
    await ctx.scenes.enter('renameEntity'); 
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(project|cashbox|transaction)_delete$/, async(ctx) => {
    await ctx.scenes.enter('deleteEntity'); 
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^cashbox_transaction_(income|expense)$/, async(ctx) => {
    await ctx.scenes.enter('moneyTransfer');
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^(member_set_role|member_delete|transaction_repeat|user_settings|(project|cashbox)_setting_\d+)$/, async ctx => {
    await ctx.answerCallbackQuery({ text: 'Действие недоступно. Откройте меню заново.' })
})

composer.callbackQuery(/^member_invite$/, async(ctx) => {
    await ctx.scenes.enter('inviteMember');
    await ctx.answerCallbackQuery();
})

composer.callbackQuery(/^back$/, async(ctx) => {
    const history = historyFor(ctx);
    let backstep: any = history.getPreviosStep();

    try{
        await render(ctx, backstep)
    }catch(err){
        await render(ctx, {type: 'start'})
    }
    await ctx.answerCallbackQuery();
})

export default composer;
