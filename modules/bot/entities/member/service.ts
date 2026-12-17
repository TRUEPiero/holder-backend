import { BotContext } from "../../core/context";
import { container } from "../../../containers";
import { EntityService } from "../../interfaces/entity.service";

const {memberService, userService} = container;

const memberServiceTg: EntityService<'member'> = {
    baseService: memberService,
    userService: userService,

    async getItem(ctx) {
        const id = ctx.session.member_id;
        
        const actor = await userService.getById(ctx.session.user_id)
        return this.baseService.getById(id, actor, ctx.session.project_id)
    },
    async getList(filter, ctx) {
        const actor = await userService.getById(ctx.session.user_id)
        await container.projectService.authorize(ctx.session.project_id, actor, 'member:read')
        filter.fieldFilter = { ...filter.fieldFilter, projectId: ctx.session.project_id, isDeleted: false }
        return this.baseService.getWithPagination(filter)
    },
    async create(ctx: BotContext) {
        const actor = await userService.getById(ctx.session.user_id)
        await container.projectService.authorize(ctx.session.project_id, actor, 'member:invite')
        const telegram = ctx.session.entityData.username;
        if (!telegram) return null
        const filter = {
            telegram
        }

        const user = await this.userService.getTelegramUser(filter);
        if(!user) return null;

        const projectId = ctx.session.project_id;

        return await this.baseService.create(user, {}, projectId);
    },
    async update(ctx: BotContext){
        
    },
    async delete(ctx: BotContext){

    },
}

export {
    memberServiceTg
}
