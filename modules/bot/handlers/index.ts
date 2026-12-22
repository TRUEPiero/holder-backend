import { Bot } from "grammy";
import { BotContext } from "../core/context";
import callbacks from './callbacks'
import commands from './commands'
import { assistantMenu } from '../assistant'
import { quickEntry } from '../quick-entry/handler'
import { favoriteMenu } from '../favorites/handler'
import { recurring } from '../recurring/menu'
import { alerts } from '../budget-notifications/menu'
import { daily } from '../daily/menu'
import { categoryBudgets } from '../category-budgets/menu'


export function setupHandlers(bot: Bot<BotContext>) {
    bot.use(callbacks);
    bot.use(commands);
    bot.use(recurring)
    bot.use(alerts)
    bot.use(daily)
    bot.use(categoryBudgets)
    bot.use(favoriteMenu)
    bot.use(assistantMenu)
    bot.use(quickEntry)
}
