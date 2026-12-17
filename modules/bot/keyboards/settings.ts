import { InlineKeyboard } from "grammy";
import { CommonKeyboard } from "./common";
import { SettingEntity } from "../../project/src/modules/setting/entities/Setting";

export class SettingKeyboard {
    static async projectSettings(data: SettingEntity[]) {
        const keyboard = new InlineKeyboard();
        
        keyboard.text('Пользователи', 'member_page_1')
                .text('Переименовать', 'project_rename')

        keyboard.append(CommonKeyboard.back())
        return InlineKeyboard.from(keyboard)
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
