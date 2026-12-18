import { ItemsKeyboard } from "../../keyboards/list";
import { MenuKeyboard } from "../../keyboards/menu";
import { SettingKeyboard } from "../../keyboards/settings";
import { EntityKeyboard } from "../../interfaces/entity.keyboard";
import { EntitySettingKeyboard } from "../../interfaces/owner-settings";

const cashboxKeyboard: EntityKeyboard & EntitySettingKeyboard = {
    item() {
        return MenuKeyboard.cashboxMenu();
    },
    async list(data, flags) {
        return ItemsKeyboard.entityList("cashbox", data, flags ?? { create: true });
    },
    async settings(data) {       
        return await SettingKeyboard.cashboxSettings(data);
    },
}

export {
    cashboxKeyboard
}
