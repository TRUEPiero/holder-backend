import { Composer } from 'grammy'
import { AppError } from '@common/errors'
import { container } from '../../containers'
import { conflict, invalid } from '../../project/src/modules/favorites/repository'
import { render } from '../lib/render'
import type { BotContext } from '../core/context'
import { actor, pageSize } from '../quick-entry/access'
import { confirm } from '../quick-entry/confirm'
import { createDraft, readDraft, transition, type Draft, type Owner } from '../quick-entry/store'
import { cancel, show, type Action, type Choice, type Menu } from './state'
import { advance, edit, parseAmount } from './form'

export const favoriteMenu = new Composer<BotContext>()
const { favorites } = container
type Card = Awaited<ReturnType<typeof favorites.get>>

async function list(ctx: BotContext, owner: Owner, afterId = 0, notice?: string) {
    const projectId = ctx.session.project_id
    const { data, nextAfterId } = await favorites.list(projectId, await actor(owner), { limit: pageSize, afterId })
    const choices: Choice[] = data.map(row => [
        (row.available ? '' : '⚠ ') + row.title, { kind: 'open', id: row.id }
    ])
    if (nextAfterId) choices.push([ctx.t('quick-more'), { kind: 'list', after: nextAfterId }])
    if (afterId) choices.push([ctx.t('fav-first'), { kind: 'list' }])
    choices.push([ctx.t('fav-new'), { kind: 'new' }], [ctx.t('daily-back'), { kind: 'project' }])
    const text = [notice, ctx.t('fav-title'), data.length ? null : ctx.t('fav-empty')].filter(Boolean).join('\n')
    await show(ctx, { userId: owner.userId, projectId, nonce: '', actions: [] }, text, choices)
}

async function preview(ctx: BotContext, menu: Menu, row: Card, draft?: Draft) {
    const text = [row.title, ctx.t('quick-' + row.type) + ' ' + (draft?.entry.amount ?? row.amount),
        row.description, row.labels.cashbox, row.labels.category, row.labels.tags.join(', ')]
    const choices: Choice[] = []
    if (draft) choices.push([ctx.t('quick-confirm'), { kind: 'confirm' }], [ctx.t('fav-once'), { kind: 'once' }])
    else text.push(ctx.t('fav-unavailable'))
    choices.push([ctx.t('fav-edit'), { kind: 'edit' }], [ctx.t('fav-delete'), { kind: 'delete' }], cancel(ctx))
    menu.preview = { id: row.id, version: row.version, draftId: draft?.id, revision: draft?.revision }
    await show(ctx, menu, text.filter(Boolean).join('\n'), choices)
}

async function open(ctx: BotContext, menu: Menu, owner: Owner, id: number) {
    const { projectId } = menu
    const row = await favorites.get(projectId, await actor(owner), id)
    if (!row.available) return preview(ctx, menu, row)
    const draft = await createDraft(owner, { projectId, cashboxId: row.cashboxId },
        { type: row.type, amount: row.amount, description: row.description ?? '' },
        ctx.update.update_id, Math.floor(Date.now()/1000), { id, version: row.version })
    if (!draft) throw conflict()
    await preview(ctx, menu, row, draft)
}

async function current(menu: Menu, owner: Owner) {
    const ref = menu.preview
    if (!ref?.draftId) throw conflict()
    const draft = await readDraft(owner, ref.draftId)
    if (!draft || draft.projectId !== menu.projectId || draft.favorite?.id !== ref.id ||
        draft.favorite.version !== ref.version || draft.revision !== ref.revision || draft.state === 'cancelled')
        throw conflict()
    return draft
}

async function handle(ctx: BotContext, menu: Menu, owner: Owner, action: Action) {
    const pid = menu.projectId
    const user = await actor(owner)
    if (action.kind === 'list') return list(ctx, owner, action.after)
    if (action.kind === 'project') {
        delete ctx.session.favorites
        return render(ctx, { entity: 'project', type: 'item', id: pid })
    }
    if (action.kind === 'open') return open(ctx, menu, owner, action.id)
    if (action.kind === 'cancel') {
        if (menu.preview?.draftId) {
            const draft = await current(menu, owner)
            if (!await transition(owner, draft, 'cancelled')) throw conflict()
        }
        return list(ctx, owner)
    }
    if (action.kind === 'confirm') {
        const draft = await current(menu, owner)
        const status = draft.state === 'done' ? 'quick-done' : await confirm(owner, draft)
        return list(ctx, owner, 0, ctx.t(status))
    }
    if (action.kind === 'once') {
        await current(menu, owner)
        return show(ctx, menu, ctx.t('fav-amount'), [cancel(ctx)], 'once')
    }
    if (action.kind === 'new') {
        menu.form = { version: 0, key: crypto.randomUUID(), fields: {
            title: '', type: 'expense', amount: '', cashboxId: 0, tagIds: []
        } }
        return edit(ctx, menu, owner, 'title')
    }
    if (menu.preview) {
        const { id, version, draftId } = menu.preview
        const row = await favorites.get(pid, user, id)
        if (row.version !== version) throw conflict()
        if (draftId && !await transition(owner, await current(menu, owner), 'cancelled')) throw conflict()
        if (action.kind === 'delete') {
            menu.preview = { id, version }
            return show(ctx, menu, ctx.t('fav-remove') + '\n' + row.title,
                [[ctx.t('fav-delete'), { kind: 'remove' }], cancel(ctx)])
        }
        if (action.kind === 'remove') {
            await favorites.remove(pid, user, id, version)
            return list(ctx, owner)
        }
        if (action.kind === 'edit') {
            delete menu.preview
            const { title, type, amount, description, cashboxId, categoryId, tagIds } = row
            menu.form = { id, version, key: crypto.randomUUID(),
                fields: { title, type, amount, description, cashboxId, categoryId, tagIds } }
            return edit(ctx, menu, owner)
        }
    }
    const form = menu.form
    if (!form) throw conflict()
    const { fields, field } = form
    switch (action.kind) {
        case 'field': return edit(ctx, menu, owner, action.field)
        case 'select': return edit(ctx, menu, owner, field, action.after)
        case 'type': fields.type = action.value; break
        case 'pick':
            if (field === 'tagIds') {
                const ids = fields.tagIds ?? []
                if (!ids.includes(action.id) && ids.length >= 10) throw invalid()
                fields.tagIds = ids.includes(action.id) ? ids.filter(id => id !== action.id) : [...ids, action.id]
                return edit(ctx, menu, owner, field)
            }
            if (field === 'categoryId' || field === 'cashboxId') fields[field] = action.id
            break
        case 'clear':
            if (field === 'tagIds') fields.tagIds = []
            if (field === 'description' || field === 'categoryId') fields[field] = null
            break
        case 'done': break
        case 'save':
            if (form.id) await favorites.update(pid, user, form.id, { ...fields, version: form.version })
            else await favorites.create(pid, user, fields, form.key)
            return list(ctx, owner)
        default: throw conflict()
    }
    return advance(ctx, menu, owner)
}

async function input(ctx: BotContext, menu: Menu, owner: Owner, text: string) {
    if (menu.input === 'once') {
        const draft = await current(menu, owner)
        const ref = draft.favorite
        if (!ref) throw conflict()
        const row = await favorites.get(menu.projectId, await actor(owner), ref.id)
        if (!row.available || row.version !== ref.version) throw conflict()
        const entry = { ...draft.entry, amount: parseAmount(text) }
        const next = await transition(owner, draft, { projectId: menu.projectId, cashboxId: row.cashboxId, entry })
        if (!next) throw conflict()
        return preview(ctx, menu, row, next)
    }
    if (!menu.form || !menu.input) throw conflict()
    if (!text || [...text].length > (menu.input === 'title' ? 80 : 500)) throw invalid()
    menu.form.fields[menu.input] = menu.input === 'amount' ? parseAmount(text) : text
    await advance(ctx, menu, owner)
}

async function respond(ctx: BotContext, value: string, button: boolean) {
    if (!ctx.from || ctx.chat?.type !== 'private') return
    const owner = { senderId: ctx.from.id, chatId: ctx.chat.id, userId: ctx.session.user_id }
    let notice: string | undefined
    try {
        const menu = ctx.session.favorites
        if (button && value === 'fav:open') await list(ctx, owner)
        else if (!menu || menu.projectId !== ctx.session.project_id || menu.userId !== owner.userId) notice = 'quick-stale'
        else {
            const user = await actor(owner)
            await container.projectService.authorize(menu.projectId, user,
                ['project:read','cashbox:read','transaction:read','transaction:create'])
            if (!button) await input(ctx, menu, owner, value.trim())
            else {
                const [, nonce, index] = value.split(':')
                const action = menu.actions[Number(index)]
                if (menu.nonce !== nonce || !action) notice = 'quick-stale'
                else await handle(ctx, menu, owner, action)
            }
        }
    } catch (error) {
        const status = error instanceof AppError ? error.status : 500
        if (status === 404 || status === 409) {
            await list(ctx, owner, 0, ctx.t('fav-stale')).catch(() => { notice = 'quick-denied' })
        } else {
            notice = status === 422 ? 'fav-invalid' : status === 403 ? 'quick-denied' : 'quick-failed'
            if (status === 500) console.warn('[favorites]', ctx.update.update_id, 'REQUEST_FAILED')
        }
    }
    if (button) await ctx.answerCallbackQuery(notice ? { text: ctx.t(notice) } : {})
    else if (notice) await ctx.reply(ctx.t(notice))
}

favoriteMenu.callbackQuery(/^fav:/, ctx => respond(ctx, ctx.callbackQuery.data, true))
favoriteMenu.on('message:text', (ctx, next) => ctx.session.favorites?.input
    ? respond(ctx, ctx.message.text, false) : next())
