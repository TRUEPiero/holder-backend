import { Composer, InlineKeyboard } from 'grammy'
import type { BotContext } from '../core/context'
import { container } from '../../containers'

export const categoryBudgets = new Composer<BotContext>()
const service = container.categoryBudgets

function label(title: string) {
    return Array.from(title.replace(/[\r\n]/g, ' ')).slice(0, 60).join('')
}

categoryBudgets.callbackQuery(/^cb:(\d+):(\d+)(?::(\d+))?$/, async ctx => {
    const projectId = Number(ctx.match[1])
    const afterId = Number(ctx.match[2])
    const id = Number(ctx.match[3] ?? 0)
    const reject = () => ctx.answerCallbackQuery(ctx.t('cb-error')).catch(() => console.warn('[category-budget] callback failed'))
    if (ctx.chat?.type !== 'private' || ctx.session.project_id !== projectId ||
        [projectId, afterId, id].some(value => value > 2147483647)) return reject()

    const started = Date.now()
    try {
        const telegramId = String(ctx.from.id)
        const actor = await container.userService.getTelegramUser({ telegramId })
        if (!actor || actor.getId() !== ctx.session.user_id || actor.getTelegramId() !== telegramId) return reject()

        const keyboard = new InlineKeyboard()
        const prefix = 'cb:' + projectId + ':'
        const lines = [ctx.t('cb-title')]
        if (id) {
            const row = await service.get(projectId, actor, id)
            lines.push(label(row.title) + ' · ' + ctx.t('cb-' + row.status),
                row.startDate + ' — ' + (row.finishedAt ?? row.endDate),
                ctx.t('cb-limit') + ' ' + row.amount,
                ctx.t('cb-spent') + ' ' + row.spent + ' (' + row.usedPercent + '%)',
                ctx.t('cb-left') + ' ' + row.remaining,
                ctx.t('cb-days') + ' ' + row.remainingDays,
                ctx.t('cb-daily') + ' ' + (row.dailyRecommendation ?? '—'),
                ctx.t('cb-history'))
            keyboard.text(ctx.t('cb-list'), prefix + afterId).row()
        } else {
            const page = await service.list(projectId, actor, { afterId, limit: 8 })
            if (!page.data.length) lines.push(ctx.t('cb-empty'))
            for (const [index, row] of page.data.entries()) {
                const name = (index + 1) + '. ' + label(row.title)
                lines.push(name + ' · ' + row.amount + ' · ' + ctx.t('cb-' + row.status),
                    row.startDate + ' — ' + (row.finishedAt ?? row.endDate))
                keyboard.text(name, prefix + afterId + ':' + row.id).row()
            }
            if (afterId) keyboard.text(ctx.t('cb-first'), prefix + '0')
            if (page.nextAfterId) keyboard.text(ctx.t('cb-next'), prefix + page.nextAfterId)
            keyboard.row()
        }
        keyboard.text(ctx.t('pm-to-budgets'), 'budgets:' + projectId)
        await ctx.editMessageText(lines.join('\n'), { reply_markup: keyboard })
        await ctx.answerCallbackQuery()
    } catch (error) {
        console.warn('[category-budget]', error instanceof Error ? error.name : 'unknown', Date.now() - started)
        await reject()
    }
})
