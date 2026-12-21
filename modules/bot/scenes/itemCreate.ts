import { Scene } from "grammy-scenes";
import { BotContext } from "../core/context";
import { render } from "../lib/render";
import { EntityServiceFactory } from "../lib/entity-factory";
import { EntityType, Step } from "../types";
import { CommonKeyboard } from "../keyboards/common";
import { EntityService } from "../interfaces/entity.service";

const scene = new Scene<BotContext>("createEntity");

scene.step(async (ctx) => {
    const entity = ctx.scene.arg === 'cashbox' ? 'cashbox' : ctx.match![1] as EntityType;

    ctx.session.entityData = {
        entity,
        title: '',
    };
})

scene.label('enter_title').step(async (ctx) => {
    await ctx.editMessageText(`Введите наименование`, {
        reply_markup: CommonKeyboard.cancelCreate()
    })
})

scene.wait('wait_title').on(['message:text', 'callback_query'], async(ctx) => {
    const choice = ctx.callbackQuery?.data;
    if(choice && choice === 'create_cancel') {
        ctx.answerCallbackQuery();
        await render(ctx, {
            type: 'page',
            entity: ctx.session.entityData.entity,
            id: 1
        });
        ctx.scene.exit();
        return;
    }

    const title = ctx.message?.text;
    if(!title) {
        scene.goto('enter_title')
    }  
    
    ctx.session.entityData.title = title;
    ctx.scene.resume();
})

scene.label('create_item').step(async(ctx) => {

    const createData = ctx.session.entityData;
    const service = EntityServiceFactory.create(createData.entity) as EntityService<'cashbox'> | EntityService<'project'>;

    try{     
        const item = await service.create(ctx)
        if(!item) throw new Error('ITEM_NOT_CREATED');

        const step: Step = {
            entity: createData.entity,
            type: 'item',
            id: item.id
        }
        
        await render(ctx, step, true);

    }catch(err){
        console.error('[bot] itemCreate REQUEST_FAILED')
        await ctx.reply('Ошибка при создании. Обратитесь в сл. под.');
    }

    ctx.scene.exit();
})

export default scene;
