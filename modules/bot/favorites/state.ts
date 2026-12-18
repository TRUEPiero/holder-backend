import { InlineKeyboard } from 'grammy'
import type { BotContext } from '../core/context'
import type { Fields } from '../../project/src/modules/favorites/repository'
import { replyOrEdit } from '../lib/send-method'

export type Field = keyof Fields
export type Input = 'title' | 'amount' | 'description' | 'once'
export type Action =
    | { kind: 'list' | 'select', after?: number }
    | { kind: 'open' | 'pick', id: number }
    | { kind: 'field', field: Field }
    | { kind: 'type', value: Fields['type'] }
    | { kind: 'new' | 'edit' | 'save' | 'delete' | 'remove' | 'cancel' | 'confirm' | 'once' | 'clear' | 'done' | 'project' }

export type Menu = {
    userId: number
    projectId: number
    nonce: string
    actions: Action[]
    input?: Input
    form?: { fields: Fields, key: string, field?: Field, id?: number, version: number }
    preview?: { id: number, version: number, draftId?: string, revision?: number }
}

export type Choice = [string, Action]

export async function show(ctx: BotContext, menu: Menu, text: string, choices: Choice[], input?: Input) {
    const nonce = crypto.randomUUID()
    const keyboard = new InlineKeyboard()
    choices.forEach(([label], index) => keyboard.text(label, 'fav:' + nonce + ':' + index).row())
    await replyOrEdit(ctx, !ctx.callbackQuery)(text, { reply_markup: keyboard })
    ctx.session.favorites = { ...menu, nonce, actions: choices.map(([, action]) => action), input }
}

export function cancel(ctx: BotContext): Choice {
    return [ctx.t('quick-cancel'), { kind: 'cancel' }]
}
