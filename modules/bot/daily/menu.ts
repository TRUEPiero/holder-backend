import { Composer, InlineKeyboard } from 'grammy'
import { container } from '../../containers'
import type { BotContext, SessionData } from '../core/context'
import { validSchedule } from './calendar'

type Draft = NonNullable<SessionData['daily']>
export const daily = new Composer<BotContext>()

async function allowed(ctx: BotContext, projectId: number) {
    const actor = await container.userService.getTelegramUser({ telegramId: String(ctx.from?.id) })
    if (!actor || actor.getId() !== ctx.session.user_id || projectId !== ctx.session.project_id) return false
    await container.projectService.authorize(projectId, actor, ['project:read','cashbox:read','transaction:read'])
    return true
}

async function promptTime(ctx: BotContext, draft: Draft) {
    const keyboard = new InlineKeyboard().text(ctx.t('daily-cancel'), 'daily:' + draft.nonce + ':cancel')
    const text = ctx.t('daily-input')
    if (ctx.callbackQuery) await ctx.editMessageText(text, { reply_markup: keyboard })
    else await ctx.reply(text, { reply_markup: keyboard })
}

async function screen(ctx: BotContext, draft: Draft, enabled: boolean) {
    const preview = draft.preview
    const key = 'daily:' + draft.nonce + ':'
    const keyboard = new InlineKeyboard()
    if (!enabled || preview) keyboard.text(ctx.t('daily-confirm'), key + 'save').row()
    keyboard.text(ctx.t('daily-edit'), key + 'edit').row()
    if (enabled) keyboard.text(ctx.t('daily-off'), key + 'off').row()
    keyboard.text(ctx.t('daily-back'), 'project_' + draft.projectId)
    const status = preview ? 'daily-confirm' : enabled ? 'daily-on' : 'daily-disabled'
    const text = [ctx.t('daily-title') + ' · #' + draft.projectId, ctx.t(status), draft.time + ' ' + draft.zone].join('\n')
    if (ctx.callbackQuery) await ctx.editMessageText(text, { reply_markup: keyboard })
    else await ctx.reply(text, { reply_markup: keyboard })
}

async function open(ctx: BotContext, projectId: number) {
    if (!await allowed(ctx, projectId)) return ctx.answerCallbackQuery(ctx.t('daily-error'))
    const userId = ctx.session.user_id
    const sub = await container.subscriptions.get(userId, projectId)
    const draft = {
        projectId, time: sub?.localTime ?? '08:00', zone: sub?.zone ?? 'UTC',
        revision: sub?.revision ?? 0, nonce: crypto.randomUUID(), editing: false
    }
    ctx.session.daily = draft
    await screen(ctx, draft, !!sub?.enabled)
    await ctx.answerCallbackQuery()
}

async function handle(ctx: BotContext, value: string) {
    if (/^\d+$/.test(value)) return open(ctx, Number(value))
    const [nonce, action] = value.split(':')
    const draft = ctx.session.daily
    if (!draft || draft.nonce !== nonce) return ctx.answerCallbackQuery(ctx.t('daily-error'))
    const { projectId, revision } = draft
    if (draft.editing) {
        if (action !== 'cancel') return ctx.answerCallbackQuery(ctx.t('daily-error'))
        if (!draft.preview) return open(ctx, projectId)
        if (!await allowed(ctx, projectId)) return ctx.answerCallbackQuery(ctx.t('daily-error'))
        const previous = { ...draft, editing: false, nonce: crypto.randomUUID() }
        await screen(ctx, previous, false)
        ctx.session.daily = previous
        return ctx.answerCallbackQuery()
    }
    if (action === 'off') {
        const changed = await container.subscriptions.disable(ctx.session.user_id, projectId, revision)
        delete ctx.session.daily
        await ctx.editMessageText(ctx.t(changed ? 'daily-disabled' : 'daily-error'))
        return ctx.answerCallbackQuery()
    }
    if (!await allowed(ctx, projectId)) return ctx.answerCallbackQuery(ctx.t('daily-error'))
    if (action === 'edit') {
        const editing = { ...draft, editing: true, nonce: crypto.randomUUID() }
        await promptTime(ctx, editing)
        ctx.session.daily = editing
    } else if (action === 'save' && await container.subscriptions.save(ctx.session.user_id, String(ctx.from?.id), draft)) {
        draft.revision++
        draft.preview = false
        draft.nonce = crypto.randomUUID()
        await screen(ctx, draft, true)
    } else return ctx.answerCallbackQuery(ctx.t('daily-error'))
    await ctx.answerCallbackQuery()
}

daily.callbackQuery(/^daily:(.+)$/, async ctx => {
    try {
        await handle(ctx, ctx.match[1])
    } catch {
        await ctx.answerCallbackQuery(ctx.t('daily-error')).catch(() => console.warn('[daily] MENU_FAILED'))
    }
})

// The owner can stop delivery even if the project menu is no longer accessible.
daily.command('daily_off', async ctx => {
    const projectId = Number(ctx.match)
    if (!Number.isSafeInteger(projectId) || projectId < 1 || projectId > 2147483647)
        return ctx.reply(ctx.t('daily-stop-help'))
    await container.subscriptions.disable(ctx.session.user_id, projectId)
    delete ctx.session.daily
    await ctx.reply(ctx.t('daily-disabled'))
})

daily.on('message:text', async (ctx, next) => {
    const draft = ctx.session.daily
    if (!draft?.editing) return next()
    const [time, zone, extra] = ctx.message.text.trim().split(/\s+/)
    if (!zone || extra || !validSchedule(time, zone)) return promptTime(ctx, draft)
    try {
        if (!await allowed(ctx, draft.projectId)) return ctx.reply(ctx.t('daily-error'))
        ctx.session.daily = { ...draft, time, zone, editing: false, preview: true, nonce: crypto.randomUUID() }
        await screen(ctx, ctx.session.daily, false)
    } catch {
        await ctx.reply(ctx.t('daily-error'))
    }
})
