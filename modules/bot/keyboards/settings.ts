import type { BotContext } from '../core/context'
import { InlineKeyboard } from "grammy";
import { CommonKeyboard } from "./common";
import { SettingEntity } from "../../project/src/modules/setting/entities/Setting";

export class SettingKeyboard {
    static projectSettings(ctx: BotContext) {
        return new InlineKeyboard()
            .text(ctx.t('pm-members'), 'member_page_1')
            .text(ctx.t('pm-rename'), 'project_rename').row()
            .text(ctx.t('pm-delete'), 'project_delete').row()
            .text(ctx.t('pm-back'), 'back')
    }

    static async cashboxSettings(data: SettingEntity[]) {

        const keyboard = new InlineKeyboard();
        
        keyboard.text('Переименовать', 'cashbox_rename')

        keyboard.append(CommonKeyboard.back())
        return InlineKeyboard.from(keyboard)
    }

    static async userSettings(data: SettingEntity[]) {
        return new InlineKeyboard();
    }

}
