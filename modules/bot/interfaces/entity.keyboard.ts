import { InlineKeyboard } from "grammy"
import { EntityListFlags } from "../types"

interface EntityKeyboard {
    list(data: any, flags?: EntityListFlags): Promise<InlineKeyboard>
    item(ctx: import('../core/context').BotContext): InlineKeyboard
}

export {
    EntityKeyboard
}
