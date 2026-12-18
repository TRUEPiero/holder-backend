import { Composer, InlineKeyboard } from 'grammy'
import { AppError } from '@common/errors'
import type { BotContext } from '../core/context'
import { authorize, accountChoices, openAccount, pageSize, projectChoices } from './access'
import { parseEntry } from './parse'
import { createDraft, readDraft, transition, type Draft, type Owner } from './store'
import { render } from '../lib/render'
import { replyOrEdit } from '../lib/send-method'
import { confirm } from './confirm'

export const quickEntry = new Composer<BotContext>()

function selection(ctx: BotContext) {
    return { projectId: ctx.session.project_id, cashboxId: ctx.session.cashbox_id }
}

function button(draft: Draft, action: string) {
    return `qe:${draft.id}:${draft.revision}:${action}`
}

async function showChoices(ctx: BotContext, owner: Owner, draft: Draft, projectId: number, after = 0) {
    const rows = projectId ? await accountChoices(owner, projectId, after) : await projectChoices(owner, after)
    const page = rows.slice(0, pageSize)
    const next = await transition(owner, draft, {
        projectId, cashboxId: 0, choices: page.map(row => row.id)
    })
    if (!next) return 'quick-stale'

    const keys = new InlineKeyboard()
    page.forEach((row, i) => keys.text(row.title, button(next, String(i))).row())
    if (rows.length > pageSize) keys.text(ctx.t('quick-more'), button(next, 'more')).row()
    if (projectId || after) keys.text(ctx.t('quick-projects'), button(next, 'projects')).row()
    keys.text(ctx.t('quick-cancel'), button(next, 'cancel'))
    const prompt = projectId ? 'quick-account' : 'quick-project'
    await replyOrEdit(ctx, !ctx.callbackQuery)(ctx.t(page.length ? prompt : 'quick-empty'), { reply_markup: keys })
}

async function preview(ctx: BotContext, owner: Owner, draft: Draft, projectId: number, cashboxId: number) {
    if (!projectId) return showChoices(ctx, owner, draft, 0)
    const { project } = await authorize(owner, projectId)
    const account = cashboxId && await openAccount(projectId, cashboxId)
    if (!account) return showChoices(ctx, owner, draft, projectId)
    const context = { projectId, cashboxId }
    const next = await transition(owner, draft, { ...context, context })
    if (!next) return 'quick-stale'
    ctx.session.project_id = projectId
    ctx.session.cashbox_id = cashboxId

    const { type, amount, description } = draft.entry
    const keys = new InlineKeyboard()
        .text(ctx.t('quick-confirm'), button(next, 'confirm')).row()
        .text(ctx.t('quick-change'), button(next, 'change')).row()
        .text(ctx.t('quick-cancel'), button(next, 'cancel'))
    // Plain text only. Never interpret a description as Telegram markup.
    const message = [
        ctx.t(type === 'income' ? 'quick-income' : 'quick-expense') + ' ' + amount,
        description, project.getTitle() + ' / ' + account.title
    ].join('\n')
    await replyOrEdit(ctx, !ctx.callbackQuery)(message, { reply_markup: keys })
}

async function finish(ctx: BotContext, owner: Owner, status: 'quick-done' | 'quick-cancelled') {
    const { projectId, cashboxId } = selection(ctx)
    if (projectId && cashboxId && await openAccount(projectId, cashboxId)) {
        await authorize(owner, projectId)
        // Back should lead to the selected project's accounts, even after switching projects.
        ctx.session.history = [
            { type: 'start' },
            { entity: 'project', type: 'page', id: 1 },
            { entity: 'project', type: 'item', id: projectId },
            { entity: 'cashbox', type: 'page', id: 1 }
        ]
        await render(ctx, { entity: 'cashbox', type: 'item', id: cashboxId })
    } else {
        await render(ctx, { type: 'start' })
    }
    return status
}

async function respond(ctx: BotContext, work: () => Promise<string | void>) {
    let status: string | void
    try {
        status = await work()
    } catch (error) {
        const denied = error instanceof AppError && [403, 404].includes(error.status)
        if (!denied) console.error('[quick-entry]', ctx.update.update_id, 'REQUEST_FAILED')
        status = denied ? 'quick-denied' : 'quick-failed'
    }

    try {
        if (ctx.callbackQuery) {
            await ctx.answerCallbackQuery(status ? { text: ctx.t(status) } : {})
        } else if (status) {
            await ctx.reply(ctx.t(status))
        }
    } catch {
        console.warn('[quick-entry]', ctx.update.update_id, 'REPLY_FAILED')
    }
}

quickEntry.on('message:text', async ctx => {
    if (ctx.session.scenes?.stack.length || ctx.chat.type !== 'private') return
    const entry = parseEntry(ctx.message.text)
    if (!entry) return
    if (entry === 'invalid') return ctx.reply(ctx.t('quick-invalid'))
    const owner = { senderId: ctx.from.id, chatId: ctx.chat.id, userId: ctx.session.user_id }
    await respond(ctx, async () => {
        const draft = await createDraft(owner, selection(ctx), entry, ctx.update.update_id, ctx.message.date)
        if (draft) return preview(ctx, owner, draft, draft.projectId, draft.cashboxId)
    })
})

quickEntry.callbackQuery(/^qe:([\w-]{22}):(\d+):(confirm|cancel|change|projects|more|[0-7])$/, async ctx => {
    if (ctx.chat?.type !== 'private') return
    const owner = { senderId: ctx.from.id, chatId: ctx.chat.id, userId: ctx.session.user_id }
    const [, id, revision, action] = ctx.match
    await respond(ctx, async () => {
        const draft = await readDraft(owner, id)
        if (!draft || draft.favorite || draft.revision !== Number(revision) || draft.state === 'cancelled')
            return 'quick-stale'
        const current = selection(ctx)
        if (current.projectId !== draft.context.projectId || current.cashboxId !== draft.context.cashboxId)
            return 'quick-stale'
        if (draft.state === 'done') return finish(ctx, owner, 'quick-done')
        if (action === 'cancel') {
            const cancelled = await transition(owner, draft, 'cancelled')
            return cancelled ? finish(ctx, owner, 'quick-cancelled') : 'quick-stale'
        }
        if (draft.cashboxId && !draft.choices) {
            if (action === 'change') return showChoices(ctx, owner, draft, draft.projectId)
            if (action === 'confirm') {
                const status = await confirm(owner, draft)
                return status === 'quick-done' ? finish(ctx, owner, status) : status
            }
        }
        if (draft.choices) {
            if (action === 'projects') return showChoices(ctx, owner, draft, 0)
            if (action === 'more' && draft.choices.length === pageSize)
                return showChoices(ctx, owner, draft, draft.projectId, draft.choices[pageSize - 1])
            const choice = draft.choices[Number(action)]
            if (choice) return draft.projectId
                ? preview(ctx, owner, draft, draft.projectId, choice)
                : showChoices(ctx, owner, draft, choice)
        }
        return 'quick-stale'
    })
})
