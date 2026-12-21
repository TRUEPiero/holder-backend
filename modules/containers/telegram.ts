import { Polling } from '../bot/core/polling'
import type { Bot } from 'grammy'
import type { BotContext } from '../bot/core/context'
import { BotService } from '../bot/services/bot.service'
import { HistoryService } from '../bot/services/history'

// Telegram starts after HTTP dependencies have already been assembled.
let active: BotService | undefined

export const polling = new Polling(state => {
    if (state === 'failed' || state === 'retrying' || state === 'stopped') {
        active = undefined
        console.warn('[bot] polling', state)
    } else {
        console.info('[bot] polling', state)
    }
}, ms => Bun.sleep(ms))

export function connectBot(bot: Bot<BotContext>) {
    active = new BotService(bot)
}

export function botUsername() {
    return active?.username() ?? null
}

export function telegram() {
    if (!active) throw new Error('Telegram is not initialized')
    return active
}

export function historyFor(ctx: BotContext) {
    return new HistoryService(ctx)
}
