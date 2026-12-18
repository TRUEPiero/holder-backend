import { ItemsKeyboard } from "../../keyboards/list";
import { MenuKeyboard } from "../../keyboards/menu";
import { SettingKeyboard } from "../../keyboards/settings";
import { EntityKeyboard } from "../../interfaces/entity.keyboard";
import { EntityListFlags } from "../../types";
import { EntitySettingKeyboard } from "../../interfaces/owner-settings";

const projectKeyboard: EntityKeyboard & EntitySettingKeyboard = {
    item(ctx) {
        return MenuKeyboard.projectMenu(ctx.session.project_id, ctx.t('daily-title'), ctx.t('fav-title'),
            ctx.t('cb-title'), ctx.t('ba-title'));
    },
    async list(data) { 
        const flags: EntityListFlags = {
            create: true
        };

        return ItemsKeyboard.entityList("project", data, flags);
    },
    async settings(data) {       
        return await SettingKeyboard.projectSettings(data);
    },
}

export {
    projectKeyboard
}
