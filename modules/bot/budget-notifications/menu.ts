import { Composer, InlineKeyboard } from 'grammy'
import type { BotContext } from '../core/context'
import { container } from '../../containers'
import { validate, type Kind, type Target } from '../../project/src/modules/budget-notifications/entity'

export type AlertMenu = {
    projectId: number
    nonce: string
    messageId: number
    kind?: Kind
    afterId: number
    choices?: { id: number, title: string }[]
    next?: number
    item?: Target & { version: number, title: string }
    editing?: boolean
    pending?: number[] | null
}

const service = container.budgetNotifications
export const alerts = new Composer<BotContext>()

async function actor(ctx: BotContext) {
    if (ctx.chat?.type !== 'private' || ctx.chat.id !== ctx.from?.id) throw Error('Private chat required')
    const telegramId = String(ctx.from?.id)
    const user = await container.userService.getTelegramUser({ telegramId })
    if (!user || user.getId() !== ctx.session.user_id || user.getTelegramId() !== telegramId)
        throw Error('Invalid binding')
    return user
}

async function screen(ctx: BotContext, menu: AlertMenu, draw: (keyboard: InlineKeyboard, key: string) => string) {
    const nonce = crypto.randomUUID()
    const keyboard = new InlineKeyboard()
    const text = draw(keyboard, 'ba:' + nonce + ':')
    if (ctx.chat?.type !== 'private') throw Error('Private chat required')
    await ctx.api.editMessageText(ctx.chat.id, menu.messageId, text, { reply_markup: keyboard })
    ctx.session.alerts = { ...menu, nonce }
}

async function list(ctx: BotContext, menu: AlertMenu, kind: Kind, afterId: number) {
    const { projectId, messageId } = menu
    const page = await service.list(projectId, await actor(ctx), kind, afterId)
    const choices = page.data.map(({ id, title }) => ({ id, title }))
    await screen(ctx, { projectId, messageId, kind, afterId, choices, next: page.nextAfterId ?? undefined, nonce: '' },
        (keyboard, key) => {
            for (const row of page.data) {
                const name = Array.from(row.title).slice(0, 40).join('')
                keyboard.text(name + ' · ' + row.endDate.toISOString().slice(0, 10), key + row.id).row()
            }
            if (afterId) keyboard.text(ctx.t('ba-list'), key + 'first')
            if (page.nextAfterId) keyboard.text(ctx.t('ba-next'), key + 'next')
            keyboard.row().text(ctx.t('pm-back'), 'ba:open:' + projectId)
            return ctx.t(page.data.length ? 'ba-' + kind : 'ba-empty')
        })
}

async function settings(ctx: BotContext, menu: AlertMenu, target: Target) {
    const state = await service.get(target, await actor(ctx))
    const title = menu.choices?.find(row => row.id === target.budgetId)?.title ?? ctx.t('ba-' + target.kind)
    const item = { ...target, title, version: state.version }
    await screen(ctx, { ...menu, item, editing: false, pending: undefined }, (keyboard, key) => {
        if (!state.enabled) keyboard.text(ctx.t('ba-confirm'), key + 'enable').row()
        keyboard.text(ctx.t('ba-edit'), key + 'edit').row()
        if (state.enabled) keyboard.text(ctx.t('ba-disable'), key + 'disable').row()
        keyboard.text(ctx.t('ba-list'), key + 'list')
        return [title, ctx.t(state.enabled ? 'ba-on' : 'ba-off'),
            ctx.t('ba-levels') + ' ' + state.thresholds.join('%, ') + '%'].join('\n')
    })
}

async function handle(ctx: BotContext, nonce: string, action: string) {
    const user = await actor(ctx)
    const projectId = ctx.session.project_id
    const messageId = ctx.callbackQuery?.message?.message_id
    if (!messageId) throw Error('No message')
    if (nonce === 'open' && action === String(projectId)) {
        await service.list(projectId, user, 'cashbox')
        return screen(ctx, { projectId, nonce, messageId, afterId: 0 }, (keyboard, key) => {
            keyboard.text(ctx.t('ba-cashbox'), key + 'cashbox').row()
                .text(ctx.t('ba-category'), key + 'category').row()
                .text(ctx.t('pm-to-budgets'), 'budgets:' + projectId)
            return ctx.t('ba-title')
        })
    }
    const menu = ctx.session.alerts
    if (!menu || menu.nonce !== nonce || menu.messageId !== messageId || menu.projectId !== projectId)
        throw Error('Stale menu')
    if (action === 'category' || action === 'cashbox') return list(ctx, menu, action, 0)
    const { kind, item } = menu
    if (!kind) throw Error('No kind')
    if (action === 'list') return list(ctx, menu, kind, menu.afterId)
    if (action === 'first') return list(ctx, menu, kind, 0)
    if (action === 'next' && menu.next) return list(ctx, menu, kind, menu.next)
    if (!item && menu.choices?.some(row => row.id === Number(action)))
        return settings(ctx, menu, { projectId, kind, budgetId: Number(action) })
    if (!item) throw Error('No budget')
    const state = await service.get(item, user)
    if (state.version !== item.version) throw Error('Stale settings')
    if (action === 'cancel') return settings(ctx, menu, item)
    if (action === 'edit') {
        return screen(ctx, { ...menu, editing: true }, (keyboard, key) => {
            keyboard.text(ctx.t('ba-cancel'), key + 'cancel')
            return ctx.t('ba-input')
        })
    }
    const levels = action === 'disable' ? null : action === 'enable' ? state.thresholds :
        action === 'save' ? menu.pending : undefined
    if (levels === undefined) throw Error('Invalid action')
    await service.set(item, user, item.version, levels)
    await settings(ctx, menu, item)
}

alerts.command('budget_alerts_off', async ctx => {
    // Opt-out also works after the menu session expires or project access is lost.
    if (ctx.chat.type !== 'private' || ctx.chat.id !== ctx.from?.id) return
    const user = await container.userService.getTelegramUser({ telegramId: String(ctx.from.id) })
    if (user) await service.stop(user)
    delete ctx.session.alerts
    await ctx.reply(ctx.t('ba-stopped'))
})

alerts.callbackQuery(/^ba:([^:]+):([^:]+)$/, async ctx => {
    try {
        await handle(ctx, ctx.match[1], ctx.match[2])
        await ctx.answerCallbackQuery()
    } catch {
        await ctx.answerCallbackQuery(ctx.t('ba-error')).catch(() => console.warn('[budget-alerts] menu failed'))
    }
})

alerts.on('message:text', async (ctx, next) => {
    const menu = ctx.session.alerts
    if (!menu?.editing || !menu.item) return next()
    try {
        if (menu.projectId !== ctx.session.project_id) throw Error('Stale project')
        const current = await service.get(menu.item, await actor(ctx))
        if (current.version !== menu.item.version) throw Error('Stale version')
        const parts = ctx.message.text.split(',').map(s => s.trim())
        const levels = parts.map(Number)
        if (!parts.every(s => /^\d{1,3}$/.test(s))) return ctx.reply(ctx.t('ba-input'))
        try { validate(levels) } catch { return ctx.reply(ctx.t('ba-input')) }
        await screen(ctx, { ...menu, editing: false, pending: levels }, (keyboard, key) => {
            keyboard.text(ctx.t('ba-confirm'), key + 'save').row().text(ctx.t('ba-cancel'), key + 'cancel')
            return ctx.t('ba-preview') + '\n' + levels.join('%, ') + '%'
        })
    } catch {
        await ctx.reply(ctx.t('ba-error'))
    }
})
