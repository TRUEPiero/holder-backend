import { dialogStore, dialogKey } from './dialogs'
import { DialogUnavailable } from './dialog-store'
import { container } from '../../containers'
import {Bot, session, type ApiClientOptions} from 'grammy';
import { connectBot, polling } from '../../containers/telegram'
import { errorHandler } from './error-handler';
import { BotContext } from './context';
import { setupHandlers } from '../handlers';
import { scenes } from '../scenes/scenes';
import { Step } from '../types';
import { i18n } from './i18n';

export async function startBot() {
    const token = process.env.BOT_TOKEN;

    if (!token) return polling.start()

    // Long polling runs independently of the HTTP listener.
    void polling.start(async ready => {
        const bot = createBot(token)
        connectBot(bot)
        await bot.start({ onStart: ready })
    })
}

export function createBot(token: string, client?: ApiClientOptions) {
    const bot = new Bot<BotContext>(token, { client });

    bot.use(async (ctx, next) => {
        if (ctx.chat?.type !== 'private') return
        try { await next() }
        catch (error) {
            if (!(error instanceof DialogUnavailable)) throw error
            const text = i18n.t(ctx.from?.language_code === 'en' ? 'en' : 'ru', 'as-stale')
            if (ctx.callbackQuery) await ctx.answerCallbackQuery(text)
            else await ctx.reply(text)
        }
    })
    bot.use(session({
        storage: dialogStore(),
        getSessionKey: ctx => dialogKey(ctx.chat?.id, ctx.from?.id),
        initial: () => ({
            history: [] as Step[],
            user_id: 0, project_id: 0, cashbox_id: 0, transaction_id: 0, member_id: 0, entityData: {}
        })
    }))
    bot.use(async (ctx, next) => {
        if (ctx.chat?.type !== 'private' || !ctx.from) return
        if (ctx.hasCommand('start') || ctx.hasCommand('budget_alerts_off')) {
            delete ctx.session.assistant
            delete ctx.session.alerts
            delete ctx.session.recurring
            // A waiting scene consumes even commands that it does not handle.
            delete ctx.session.scenes
            delete ctx.session.daily
            delete ctx.session.favorites
            ctx.session.entityData = {}
            return next()
        }
        const user = await container.userService.getTelegramUser({ telegramId: String(ctx.from.id) })
        if (!user || user.getId() !== ctx.session.user_id) return
        return next()
    })
    bot.use(i18n);
    bot.use(scenes.manager());
    // A previous preview must not advance a different scene's callback step.
    bot.use(async (ctx, next) => {
        const button = ctx.callbackQuery?.data
        if (ctx.session.scenes?.stack.length && /^(asst|qe|daily|fav|cb|ba|rb|budgets):/.test(button ?? '')) {
            await ctx.answerCallbackQuery({ text: ctx.t('quick-busy') })
            return
        }
        if (button && !button.startsWith('asst:')) delete ctx.session.assistant
        if (button && !button.startsWith('fav:')) delete ctx.session.favorites
        if (button && !button.startsWith('ba:')) delete ctx.session.alerts
        if (button && !button.startsWith('rb:')) delete ctx.session.recurring
        if (/^(asst:|fav:open|cb:|ba:|rb:|budgets:)/.test(button ?? '')) delete ctx.session.daily
        return next()
    })
    bot.use(scenes);


    bot.catch(errorHandler);
    setupHandlers(bot);

    return bot
}
