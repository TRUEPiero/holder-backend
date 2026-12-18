import type { BotContext } from '../core/context'
import { container } from '../../containers'
import { Money } from '../../project/src/modules/cashbox/entities/Money'
import { invalid } from '../../project/src/modules/favorites/repository'
import { accountChoices, actor, pageSize } from '../quick-entry/access'
import type { Owner } from '../quick-entry/store'
import { cancel, show, type Choice, type Field, type Menu } from './state'

const order: Field[] = ['title', 'type', 'amount', 'description', 'cashboxId', 'categoryId', 'tagIds']

function fieldLabel(ctx: BotContext, field: Field) {
    return ctx.t(field === 'title' ? 'fav-title-field' : 'fav-' + field)
}

export function parseAmount(text: string) {
    return new Money(text.trim().replace(',', '.')).get().toFixed()
}

export async function edit(ctx: BotContext, menu: Menu, owner: Owner, field?: Field, after = 0) {
    const form = menu.form
    if (!form) throw invalid()
    form.field = field
    const { fields } = form
    const choices: Choice[] = []
    if (!field) {
        for (const name of order) choices.push([fieldLabel(ctx, name), { kind: 'field', field: name }])
        choices.push([ctx.t('fav-save'), { kind: 'save' }], cancel(ctx))
        const summary = [fields.title, ctx.t('quick-' + fields.type) + ' ' + fields.amount, fields.description]
        return show(ctx, menu, summary.filter(Boolean).join('\n'), choices)
    }
    const prompt = fieldLabel(ctx, field)
    if (field === 'title' || field === 'amount' || field === 'description') {
        if (field === 'description') choices.push([ctx.t('fav-none'), { kind: 'clear' }])
        return show(ctx, menu, prompt, [...choices, cancel(ctx)], field)
    }
    if (field === 'type') {
        for (const value of ['income','expense'] as const) choices.push([ctx.t('quick-' + value), { kind: 'type', value }])
    } else {
        const { projectId } = menu
        const options = { limit: pageSize + 1, afterId: after }
        const rows = field === 'cashboxId' ? await accountChoices(owner, projectId, after)
            : field === 'categoryId' ? (await container.catalog.categories(projectId, await actor(owner), options)).data
            : (await container.catalog.tags(projectId, await actor(owner), options)).data
        for (const row of rows.slice(0, pageSize)) {
            const index = field === 'tagIds' ? fields.tagIds?.indexOf(row.id) ?? -1 : -1
            choices.push([(index < 0 ? '' : '✓ ' + (index + 1) + ' · ') + row.title, { kind: 'pick', id: row.id }])
        }
        if (rows.length > pageSize) choices.push([ctx.t('quick-more'), { kind: 'select', after: rows[pageSize - 1].id }])
        if (after) choices.push([ctx.t('fav-first'), { kind: 'select' }])
        if (field === 'categoryId' || field === 'tagIds') choices.push([ctx.t('fav-none'), { kind: 'clear' }])
        if (field === 'tagIds') choices.push([ctx.t('fav-done'), { kind: 'done' }])
    }
    return show(ctx, menu, prompt, [...choices, cancel(ctx)])
}

export function advance(ctx: BotContext, menu: Menu, owner: Owner) {
    const form = menu.form
    if (!form?.field) throw invalid()
    const next = form.id ? undefined : order[order.indexOf(form.field) + 1]
    return edit(ctx, menu, owner, next)
}
