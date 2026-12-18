import { Composer, InlineKeyboard } from 'grammy'
import type { BotContext } from '../core/context'
import { container } from '../../containers'
import type { Input, Revision } from '../../project/src/modules/recurring-budgets/service'
import { positive } from '../../project/src/modules/recurring-budgets/entity'
import type { UserEntity } from '../../user/src/modules/user/entities/User'

const service = container.recurring
export const recurring = new Composer<BotContext>()
type Field = 'base' | 'name' | 'cap' | 'description'
type Button = [label: string, action: string]
export type Menu = {
    project: number, message: number, nonce: string, actions: string[],
    id?: number, version?: number, consentVersion?: number,
    draft?: Input, key?: string, patch?: Revision, field?: Field
}

async function actor(ctx: BotContext) {
    if (ctx.chat?.type !== 'private' || ctx.chat.id !== ctx.from?.id) throw Error('Private chat required')
    const user = await container.userService.getTelegramUser({ telegramId: String(ctx.from.id) })
    if (!user || user.getId() !== ctx.session.user_id) throw Error('Stale binding')
    return user
}

async function screen(ctx: BotContext, menu: Menu, lines: string[], buttons: Button[]) {
    const nonce = crypto.randomUUID()
    const keyboard = new InlineKeyboard()
    if (!ctx.from) throw Error('Missing sender')
    for (const [label, action] of buttons)
        keyboard.text(label, 'rb:' + nonce + ':' + action).row()
    if (!menu.id && !menu.draft && buttons.some(([, action]) => action === 'new'))
        keyboard.text(ctx.t('pm-to-budgets'), 'budgets:' + menu.project)
    await ctx.api.editMessageText(ctx.from.id, menu.message, lines.join('\n'), { reply_markup: keyboard })
    ctx.session.recurring = { ...menu, nonce, actions: buttons.map(([, action]) => action) }
}

function root(menu: Menu): Menu {
    return { project: menu.project, message: menu.message, nonce: '', actions: [] }
}

async function list(ctx: BotContext, user: UserEntity, menu: Menu, afterId = 0) {
    const rows = await service.list(menu.project, user, { afterId, limit: 6 })
    const buttons: Button[] = rows.data.map(row => [row.title || '#' + row.id, 'item' + row.id])
    if (rows.nextAfterId) buttons.push([ctx.t('ba-next'), 'list' + rows.nextAfterId])
    if (afterId) buttons.push([ctx.t('ba-list'), 'list'])
    buttons.push([ctx.t('rb-create'), 'new'])
    return screen(ctx, root(menu), [ctx.t('rb-title')], buttons)
}

async function details(ctx: BotContext, user: UserEntity, menu: Menu, id: number) {
    const row = await service.get(menu.project, user, id)
    const t = (name: string) => ctx.t('rb-' + name)
    const lines = [row.title || '#' + id, row.description || '', t(row.frequency) + ' · ' + t(row.mode),
        t('base') + ' ' + row.baseAmount, row.carryEnabled ? t('cap') + ' ' + (row.carryCap ?? t('full')) : t('none'),
        row.enabled ? t('next') + ' ' + row.nextStart.toISOString() : t('paused') + ' ' + (row.reason ?? ''),
        t(row.notifications.enabled ? 'on' : 'off')]
    const state = { ...root(menu), id, version: row.version, consentVersion: row.notifications.version }
    return screen(ctx, state, lines.filter(Boolean), [
        [t('edit'), 'edit'], [t(row.enabled ? 'stop' : 'resume'), row.enabled ? 'stop' : 'resume'],
        [t(row.notifications.enabled ? 'no' : 'yes'), row.notifications.enabled ? 'no' : 'yes'],
        [t('history'), 'history'], [ctx.t('ba-list'), 'list']
    ])
}

async function history(ctx: BotContext, user: UserEntity, menu: Menu, id: number, afterId: number) {
    const rows = await service.runs(menu.project, user, id, { afterId, limit: 5 })
    const lines = [ctx.t(rows.data.length ? 'rb-history' : 'rb-empty')]
    for (const run of rows.data) {
        const s = run.snapshot
        lines.push(run.periodStart.toISOString() + ' – ' + run.periodEnd.toISOString())
        if (run.reason) lines.push(ctx.t('rb-overlap'))
        else lines.push(ctx.t('rb-fix') + ' ' + run.calculatedAt.toISOString(),
            ctx.t('rb-limit') + ' ' + s.previous + ' · ' + ctx.t('rb-spent') + ' ' + s.spent,
            ctx.t('rb-base') + ' ' + s.baseAmount + ' + ' + ctx.t('rb-carry') + ' ' + s.carry + ' = ' + s.amount)
    }
    const buttons: Button[] = []
    if (rows.nextAfterId) buttons.push([ctx.t('ba-next'), 'history' + rows.nextAfterId])
    buttons.push([ctx.t('ba-cancel'), 'item' + id])
    return screen(ctx, menu, lines, buttons)
}

async function confirm(ctx: BotContext, user: UserEntity, menu: Menu, draft: Input) {
    const s = await service.preview(menu.project, user, draft)
    const t = (name: string) => ctx.t('rb-' + name)
    return screen(ctx, { ...menu, draft, field: undefined }, [
        t('preview') + ' #' + draft.sourceBudgetId, t(draft.frequency) + ' · ' + t(draft.mode),
        t('next') + ' ' + s.nextStart.toISOString(), t('base') + ' ' + s.baseAmount,
        t('carry') + ' ' + s.carry, t('total') + ' ' + s.amount, t('reset')
    ], [[ctx.t('ba-confirm'), 'create'], [ctx.t('ba-cancel'), 'carry']])
}

async function handle(ctx: BotContext, user: UserEntity, menu: Menu, action: string) {
    const { project, id, draft } = menu
    const t = (name: string) => ctx.t('rb-' + name)
    const back = (action: string): Button => [ctx.t('ba-cancel'), action]
    const number = Number(action.replace(/^\D+/, ''))
    if (action.startsWith('list')) return list(ctx, user, menu, number)
    if (action.startsWith('item')) return details(ctx, user, menu, number)
    if (action === 'new') {
        await service.list(project, user)
        return screen(ctx, root(menu), [t('source')], [
            [ctx.t('ba-cashbox'), 'cashbox'], [ctx.t('ba-category'), 'category'], back('list')
        ])
    }
    if (action.startsWith('cashbox') || action.startsWith('category')) {
        const kind = action.startsWith('cashbox') ? 'cashbox' : 'category'
        const rows = await service.sources(project, user, kind, { afterId: number, limit: 6 })
        const buttons: Button[] = rows.data.map(row => [
            row.title.slice(0,35) + ' · ' + row.endDate.toISOString().slice(0,10), 'pick' + row.id
        ])
        if (rows.nextAfterId) buttons.push([ctx.t('ba-next'), kind + rows.nextAfterId])
        buttons.push(back('new'))
        const initial: Input = { kind, sourceBudgetId: 0, mode: 'calendar', frequency: 'month' }
        return screen(ctx, { ...root(menu), draft: initial }, [ctx.t(rows.data.length ? 'rb-source' : 'ba-empty')], buttons)
    }
    if (draft) {
        if (action.startsWith('pick')) {
            const selected = { ...draft, sourceBudgetId: number }
            await service.preview(project,user,selected)
            return screen(ctx, { ...menu, draft: selected, key: crypto.randomUUID() }, [t('mode')],
                [[t('anchor'),'anchor'], [t('calendar'),'calendar'], back(draft.kind)])
        }
        if (action === 'create' && menu.key) {
            const row = await service.create(project, user, draft, menu.key)
            return details(ctx,user,menu,row.id)
        }
        await service.preview(project,user,draft)
        if (action === 'anchor' || action === 'calendar') {
            return screen(ctx, { ...menu, draft: { ...draft, mode: action } }, [t('frequency')], [
                [t('week'),'week'], [t('month'),'month'], [t('quarter'),'quarter'], [t('year'),'year'],
                back('pick' + draft.sourceBudgetId)
            ])
        }
        if (action === 'none' || action === 'full')
            return confirm(ctx,user,menu,{ ...draft, carryEnabled: action === 'full', carryCap: null })
        if (action === 'cap') return screen(ctx, { ...menu, field: 'cap' }, [t('cap'), t('enter')], [back('carry')])
        const frequency = action === 'carry' ? draft.frequency : action
        if (frequency === 'week' || frequency === 'month' || frequency === 'quarter' || frequency === 'year')
            return screen(ctx, { ...menu, field: undefined, draft: { ...draft, frequency } }, [t('carry')],
                [[t('none'),'none'], [t('full'),'full'], [t('cap'),'cap'], back(draft.mode)])
    }
    if (!id || !menu.version) throw Error('Missing schedule')
    if (action.startsWith('history')) return history(ctx,user,menu,id,number)
    return changeSettings(ctx, user, menu, action, id, menu.version)
}

async function changeSettings(ctx: BotContext, user: UserEntity, menu: Menu, action: string, id: number, version: number) {
    const { project } = menu
    const t = (name: string) => ctx.t('rb-' + name)
    const back = (action: string): Button => [ctx.t('ba-cancel'), action]
    if (action === 'yes' || action === 'no') {
        if (menu.consentVersion === undefined) throw Error('Missing consent')
        await service.consent(project,user,id,action === 'yes',menu.consentVersion)
        return details(ctx,user,menu,id)
    }
    const row = await service.get(project,user,id,true)
    if (row.version !== version) throw Error('Stale version')
    if (action === 'save' && menu.patch) {
        await service.update(project,user,id,menu.patch)
        return details(ctx,user,menu,id)
    }
    if (action === 'edit')
        return screen(ctx,{ ...menu, field: undefined, patch: undefined },[t('edit')],[
            [t('base'),'base'], [t('name'),'name'], [t('description'),'description'],
            [t('none'),'none'], [t('full'),'full'], [t('cap'),'cap'], back('item' + id)
        ])
    if (action === 'base' || action === 'name' || action === 'description' || action === 'cap')
        return screen(ctx,{ ...menu, field: action },[t(action), t('enter')],[back('edit')])
    const toggle = action === 'stop' || action === 'resume'
    const patch = toggle ? { version, enabled: action === 'resume' } : { version, carryEnabled: action === 'full', carryCap: null }
    return screen(ctx,{ ...menu, patch },[t(action),t('reset')],[[ctx.t('ba-confirm'),'save'],back(toggle ? 'item' + id : 'edit')])
}

recurring.callbackQuery(/^rb:([^:]+):([^:]+)$/, async ctx => {
    try {
        const user = await actor(ctx)
        const [, nonce, action] = ctx.match
        const project = ctx.session.project_id
        const message = ctx.callbackQuery.message?.message_id
        if (!message) throw Error('Missing message')
        if (nonce === 'open' && action === String(project)) {
            await list(ctx,user,{ project, message, nonce, actions: [] })
        } else {
            const menu = ctx.session.recurring
            if (!menu || menu.nonce !== nonce || menu.message !== message || menu.project !== project ||
                !menu.actions.includes(action)) throw Error('Stale callback')
            await handle(ctx,user,menu,action)
        }
        await ctx.answerCallbackQuery()
    } catch {
        await ctx.answerCallbackQuery(ctx.t('rb-error').slice(0,190)).catch(() => console.warn('[schedule] CALLBACK_FAILED'))
    }
})

recurring.on('message:text', async (ctx,next) => {
    const menu = ctx.session.recurring
    if (!menu?.field) return next()
    try {
        const user = await actor(ctx)
        const { id, version, field, project, draft } = menu
        if (project !== ctx.session.project_id) throw Error('Stale project')
        const text = ctx.message.text.trim()
        if (!text || text.length > (field === 'description' ? 500 : 128)) throw Error('Invalid value')
        const value = text === '-' ? null : text
        if (field === 'cap' && value !== null) positive(value)
        if (field === 'base') positive(text)
        if (draft) return await confirm(ctx,user,menu,{ ...draft, carryEnabled: true, carryCap: value })
        if (!id || !version || (await service.get(project,user,id,true)).version !== version) throw Error('Stale version')
        const patch: Revision = { version }
        if (field === 'base') patch.baseAmount = text
        if (field === 'name') patch.title = value
        if (field === 'description') patch.description = value
        if (field === 'cap') {
            patch.carryEnabled = true
            patch.carryCap = value
        }
        await screen(ctx,{ ...menu, patch, field: undefined },[ctx.t('rb-' + field),text],
            [[ctx.t('ba-confirm'),'save'],[ctx.t('ba-cancel'),'edit']])
    } catch {
        const cancel = menu.draft ? 'carry' : 'edit'
        await screen(ctx, menu, [ctx.t('rb-error'),ctx.t('rb-enter')], [[ctx.t('ba-cancel'),cancel]])
            .catch(() => console.warn('[schedule] INPUT_FAILED'))
    }
})
