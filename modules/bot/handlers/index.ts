import { Bot } from "grammy";
import { BotContext } from "../core/context";
import callbacks from './callbacks'
import commands from './commands'
import { quickEntry } from '../quick-entry/handler'
import { favoriteMenu } from '../favorites/handler'
import { daily } from '../daily/menu'


export function setupHandlers(bot: Bot<BotContext>) {
    bot.use(callbacks);
    bot.use(commands);
    bot.use(daily)
    bot.use(favoriteMenu)
    bot.use(quickEntry)
}
