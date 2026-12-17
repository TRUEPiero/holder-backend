import { Composer } from "grammy";
import { BotContext } from "../../core/context";
import { render } from "../../lib/render";
import { container } from "../../../containers";

const { userService } = container
const composer = new Composer<BotContext>()

composer.command('start', async ctx => {
    if (!ctx.from || ctx.chat.type !== 'private') return
    const telegramId = String(ctx.from.id)
    const user = ctx.match
        ? await userService.bindTelegram(ctx.match, telegramId, ctx.from.username).catch(() => null)
        : await userService.getTelegramUser({ telegramId })
    if (!user) return ctx.reply(ctx.t('user-empty'))

    ctx.session.user_id = user.getId()
    ctx.session.history = []
    await ctx.i18n.setLocale(user.getLocale())
    await render(ctx, { type: 'start' }, true)
})

export default composer
