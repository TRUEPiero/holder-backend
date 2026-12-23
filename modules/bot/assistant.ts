import { financialAnswer } from './financial-answer'
import { Composer, InlineKeyboard } from 'grammy'
import type { BotContext } from './core/context'
import { container } from '../containers'
import { compile } from '../assistant/rules'
import { parseQuestion } from '../assistant/questions'
import type { Reaction } from '../assistant/recommendation-service'

export type AssistantMenu = {
    userId: number, projectId: number, chat: number, nonce: string, expires: number,
    revision: number, personalRevision: number, messageId?: number, asking?: boolean,
    cards?: { id: string, version: number }[], card?: { id: string, version: number }
}
const api = container.assistantApi
export const assistantMenu = new Composer<BotContext>()

export function validButton(menu: AssistantMenu | undefined, userId: number, projectId: number, chat: number,
    nonce: string, now: number) {
    return !!menu && menu.userId === userId && menu.projectId === projectId && menu.chat === chat &&
        menu.nonce === nonce && menu.expires > now
}

export function acceptsText(text: string, asking: boolean, busy: boolean) {
    if (busy || text.startsWith('/')) return false
    return asking || !!parseQuestion(text).intent
}

const numeric = new Set(['net', 'months', 'monthlyTarget', 'expense', 'income', 'amount', 'averageCheck', 'remaining', 'delta', 'special',
    'regular', 'saved', 'average', 'gap', 'upper', 'count', 'target', 'observed', 'median', 'pace'])

export function values(data: unknown, hidden: boolean, label: (name: string) => string): string[] {
    if (hidden || !data || typeof data !== 'object') return []
    const result: string[] = []
    for (const [field, value] of Object.entries(data)) {
        if (field === 'categoryTitle' && typeof value === 'string') result.unshift(value)
        else if (field === 'variants' && Array.isArray(value)) {
            for (const option of value) {
                if (typeof option?.target === 'number' && typeof option.upper === 'string')
                    result.push('• ' + option.target + ' → ' + label('upTo') + ' ' + option.upper)
            }
        }
        else if (field === 'code' && (value === 'A06' || value === 'D01')) result.push(label(value))
        else if (field === 'contributions') continue
        else if (field === 'previous' || field === 'current') {
            result.push(label(field === 'previous' ? 'before' : 'after'), ...values(value, false, label))
        }
        else if (numeric.has(field) && (typeof value === 'string' || typeof value === 'number'))
            result.push(label(field) + ' ' + value)
        else if (typeof value === 'object') result.push(...values(value, false, label))
        if (result.length >= 12) break
    }
    return result.slice(0, 12)
}

type Answer = {
    status: string, template?: string, parameters: unknown, reason?: string, current?: object
}

export function answerLines(result: Answer, hidden: boolean, label: (name: string) => string) {
    const lines = [label(result.template ?? result.status)]
    if (result.reason) lines.push(label(result.reason))
    if (result.current) lines.push(label('current'))
    const details = values(result.current ?? result.parameters, hidden, label)
    if (details.length) lines.push(...details)
    else if (hidden && (result.current || !result.reason)) lines.push(label('hidden'))
    else if (!result.reason) lines.push(label('noDetails'))
    return lines
}

async function screen(ctx: BotContext, action: string, question?: string) {
    if (!ctx.from || ctx.chat?.type !== 'private') return
    const old = ctx.session.assistant
    const { user_id: userId, project_id: projectId } = ctx.session
    const actor = await container.userService.getTelegramUser({ telegramId: String(ctx.from.id) })
    if (!actor || actor.getId() !== userId) throw new Error('Unlinked')
    if (!projectId) return ctx.reply(ctx.t('as-project'), {
        reply_markup: new InlineKeyboard().text(ctx.t('as-project'), 'project_page_1')
    })
    const key = { userId, projectId }
    const project = await container.projectService.authorize(projectId, actor, ['project:read','cashbox:read','transaction:read'])
    const settings = await api.readSettings(key)
    if (!settings || typeof settings !== 'object' || !('effectiveSettings' in settings)) throw new Error('Missing profile')
    const personal = settings.effectiveSettings
    if (action !== 'open' && !(action === 'answer' && !old?.asking) && (!old || old.revision !== settings.revision || old.personalRevision !== personal.revision))
        throw new Error('Expired')
    const menu: AssistantMenu = {
        userId, projectId, chat: ctx.chat.id, nonce: crypto.randomUUID(), expires: Date.now() + 15 * 60000,
        revision: settings.revision, personalRevision: personal.revision
    }
    const keyboard = new InlineKeyboard()
    const lines = [ctx.t('as-title') + ' · ' + project.getTitle()]
    const button = (text: string, name: string) => keyboard.text(text, 'asst:' + menu.nonce + ':' + name)
    const label = (name: string) => ctx.t('as-' + name)
    const show = (data: unknown) => lines.push(...values(data, personal.hideAmounts, label))
    const token = 'telegram-' + old?.nonce
    if (action === 'toggle' || action === 'weekly' || action === 'alerts') {
        const change = action === 'toggle' ? { enabled: !settings.enabled }
            : action === 'weekly' ? { weeklyEnabled: !settings.weeklyEnabled }
                : { urgentTypes: settings.urgentTypes.length ? [] : ['A04', 'A06', 'D01'] }
        await api.preferences(key, { revision: settings.revision, ...change }, token)
        return screen(ctx, 'open')
    }
    if (action === 'mask') {
        await api.user(userId, { revision: personal.revision, hideAmounts: !personal.hideAmounts }, token)
        return screen(ctx, 'open')
    }
    if (action === 'open' || action === 'home') {
        lines.push(ctx.t(settings.enabled ? 'as-on' : 'as-off'))
        if (settings.enabled) {
            button(label('overview'), 'overview')
            button(label('cards'), 'cards').row()
            button(label('ask'), 'ask')
        }
        button(label('settings'), 'settings').row()
        keyboard.text(ctx.t('pm-back'), 'project_' + projectId)
    } else {
        if (action === 'settings') {
            lines.push(personal.zone, settings.strategy)
            button(label(settings.enabled ? 'disable' : 'enable'), 'toggle').row()
            button(label('rules'), 'rules').row()
            button(label(personal.hideAmounts ? 'show' : 'mask'), 'mask').row()
            if (settings.enabled) {
                button(label('weekly') + (settings.weeklyEnabled ? ' ✓' : ''), 'weekly').row()
                button(label('alerts') + (settings.urgentTypes.length ? ' ✓' : ''), 'alerts').row()
            }
        } else if (action === 'rules') {
            const active = await container.assistantRules.read(actor, projectId, 'active')
            if (!('version' in active) || !('payload' in active)) throw new Error('Missing rules')
            const rules = compile(active.payload)
            lines.push(label('rules') + ' v' + active.version)
            for (const code of rules.enabled) {
                const params = Object.entries(rules.params[code]).filter(([name]) =>
                    !personal.hideAmounts || name !== 'minDelta')
                lines.push(label(code) + ' · ' + params.map(([k,v]) => k + ' ' + v).join(', '))
            }
            for (const rule of rules.custom.filter(r => r.enabled)) lines.push(rule.key)
        } else if (!settings.enabled) return screen(ctx, 'open')
        else if (action === 'overview') {
            lines.push(label('overview'))
            show(await api.weekly(key))
            if (personal.hideAmounts) lines.push(label('hidden'))
        } else if (action === 'ask') {
            menu.asking = true
            lines.push(label('prompt'))
        } else if (action === 'answer') {
            if (!question || question.length > 256) throw new Error('Invalid question')
            const result = await api.ask(key, { text: question })
            if ('periodLabel' in result && result.periodLabel) lines.push(...financialAnswer(result, personal.hideAmounts,
                (key, args) => ctx.t('as-' + key, args)))
            else if ('parameters' in result) lines.push(...answerLines(result, personal.hideAmounts, label))
            else if ('choices' in result && result.choices) {
                lines.push(label(result.choices.length ? 'clarify' : 'noCategory'))
                lines.push(...result.choices.slice(0, 5).map(c => c.path))
            } else lines.push(label(result.status))
            button(label('ask'), 'ask').row()
        } else if (action === 'cards') {
            const page = await api.page(key, 'recommendations', { limit: 6 })
            menu.cards = []
            for (const card of page.data) {
                if (!('version' in card)) continue
                button(label(card.topic), 'card' + menu.cards.length).row()
                menu.cards.push({ id: card.id, version: card.version })
            }
            lines.push(label(menu.cards.length ? 'cards' : 'empty'))
        } else if (action.startsWith('card')) {
            const entry = old?.cards?.[Number(action.slice(4))]
            if (!entry) throw new Error('Expired')
            const card = await api.detail(key, 'card', entry.id)
            if (!card || !('topic' in card) || card.version !== entry.version) throw new Error('Expired')
            menu.card = entry
            lines.push(label(card.topic), label(card.status))
            if (card.insightId) show(await api.detail(key, 'insights', card.insightId))
            if (card.status !== 'accepted') {
                if (Array.isArray(card.variants) && card.variants.length) {
                    for (const [i, variant] of card.variants.entries()) {
                        lines.push('#' + (i + 1))
                        show(variant)
                        button(label('accept') + ' #' + (i + 1), 'accept' + i).row()
                    }
                } else button(label('accept'), 'accept').row()
                button(label('later'), 'later')
            }
            button(label('hide'), 'hide').row()
            button(label('cards'), 'cards').row()
        } else if (old?.card && /^(accept\d*|hide|later)$/.test(action)) {
            const reaction: Reaction = action === 'later' ? { version: old.card.version, action: 'snooze', days: 7 }
                : { version: old.card.version, action: action === 'hide' ? 'hide' : 'accept',
                    variant: action.length > 6 ? Number(action.slice(6)) : undefined }
            await api.react(key, old.card.id, reaction, token)
            lines.push(label({ accept: 'accepted', snooze: 'snoozed', hide: 'hiddenCard', view: 'viewed' }[reaction.action]))
            button(label('cards'), 'cards').row()
        } else throw new Error('Expired')
        button(menu.asking ? ctx.t('daily-cancel') : ctx.t('pm-back'), 'home')
    }
    const text = lines.join('\n').slice(0, 3900)
    const options = { reply_markup: keyboard }
    const messageId = ctx.callbackQuery?.message?.message_id ?? (old?.asking ? old.messageId : undefined)
    if (messageId) {
        await ctx.api.editMessageText(ctx.chat.id, messageId, text, options)
        menu.messageId = messageId
    } else menu.messageId = (await ctx.reply(text, options)).message_id
    ctx.session.assistant = menu
}

async function open(ctx: BotContext, action: string, question?: string) {
    try { await screen(ctx, action, question) }
    catch {
        delete ctx.session.assistant
        if (ctx.callbackQuery) return ctx.answerCallbackQuery(ctx.t('as-stale'))
        return ctx.reply(ctx.t('as-stale'))
    }
    if (ctx.callbackQuery) await ctx.answerCallbackQuery()
}

assistantMenu.callbackQuery(/^asst:([^:]+):([a-z0-9]+)$/, async ctx => {
    const [, nonce, action] = ctx.match
    const { assistant, user_id, project_id } = ctx.session
    if (action === 'open' && nonce === String(project_id)) return open(ctx, action)
    if (!validButton(assistant, user_id, project_id, ctx.chat?.id ?? 0, nonce, Date.now()))
        return ctx.answerCallbackQuery(ctx.t('as-stale'))
    return open(ctx, action)
})

assistantMenu.command('assistant', ctx => open(ctx, 'open'))
assistantMenu.command('ask', ctx => {
    delete ctx.session.assistant
    return open(ctx, ctx.match ? 'answer' : 'open', ctx.match)
})
assistantMenu.on('message:text', (ctx, next) => {
    const state = ctx.session.assistant
    const busy = !!ctx.session.scenes?.stack.length || !!ctx.session.daily?.editing
    if (!acceptsText(ctx.message.text, !!state?.asking, busy)) return next()
    if (state?.asking && !validButton(state, ctx.session.user_id, ctx.session.project_id, ctx.chat.id, state.nonce, Date.now()))
        return ctx.reply(ctx.t('as-stale'))
    return open(ctx, 'answer', ctx.message.text)
})
