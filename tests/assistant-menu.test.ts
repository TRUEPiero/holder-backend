import { financialAnswer, type DetailedReply } from '../modules/bot/financial-answer'
import { Amount } from '../modules/assistant/facts'
import { alternatives } from '../modules/assistant/recommendations'
import { i18n } from '../modules/bot/core/i18n'
import { createBot } from '../modules/bot/core/bot'
import { DialogStore, DialogUnavailable } from '../modules/bot/core/dialog-store'
import { test, expect, spyOn } from 'bun:test'
import { acceptsText, validButton, values, answerLines } from '../modules/bot/assistant'
import { parseEntry } from '../modules/bot/quick-entry/parse'

test('monthly options explain the baseline, count and the remaining savings gap', () => {
    const gross = new Amount(16200)
    const options = [{ categoryTitle: 'Доставка', categoryId: 1, count: 18, gross,
        variants: alternatives(18, gross, new Amount(8)) }]
    const reply: DetailedReply = {
        status: 'answer', template: 'target', locale: 'ru', zone: 'UTC', periodLabel: new Date('2026-11-01'),
        parameters: { monthlyTarget: '30000', goal: { average: '20800', gap: '9200', remaining: '9200' }, options }
    }
    for (const locale of ['ru', 'en']) {
        const format = (hidden: boolean) => financialAnswer({ ...reply, locale }, hidden,
            (name, args) => i18n.t(locale, 'as-' + name, args)).join('\n').replace(/[\u2068\u2069]/g, '')
        const text = format(false)
        expect(text).toContain('16 200')
        expect(text).toContain('9 200')
        expect(text).toContain('1 800')
        expect(text).toContain(locale === 'ru' ? 'ещё 200' : 'gap of 200')
        expect(format(true)).not.toMatch(/\d/)
    }
})

test('empty assistant answers explain the reason without exposing masked amounts', () => {
    const label = (name: string) => name
    const result = { status: 'insufficient_history', template: 'target', parameters: null,
        reason: 'needTarget', current: { income: '15000', expense: '10000', net: '5000', months: 0 } }
    expect(answerLines(result, false, label)).toContain('expense 10000')
    expect(answerLines(result, true, label)).toContain('needTarget')
    expect(answerLines(result, true, label).join(' ')).not.toContain('10000')
    expect(answerLines({ status: 'answer', template: 'budget', parameters: [], reason: 'noBudget' },
        false, label)).toContain('noBudget')
})

test('assistant does not consume signed payments or active scenes', () => {
    for (const text of ['450 кофе', '-450 кофе', '+50000 зарплата']) {
        expect(acceptsText(text, false, false)).toBe(false)
        expect(typeof parseEntry(text)).toBe('object')
    }
    expect(acceptsText('/start', true, false)).toBe(false)
    expect(acceptsText('450 кофе', true, false)).toBe(true)
    expect(acceptsText('На чём можно сэкономить?', false, true)).toBe(false)
})

test('stale buttons and missing context are rejected, masked detail has no amounts', () => {
    const menu = { userId: 1, projectId: 2, chat: 3, expires: 10, nonce: 'one', revision: 1, personalRevision: 1 }
    expect(validButton(menu, 1, 2, 3, 'one', 9)).toBe(true)
    expect(validButton(menu, 1, 2, 3, 'one', 10)).toBe(false)
    expect(validButton(undefined, 1, 2, 3, 'one', 9)).toBe(false)
    expect(validButton(menu, 1, 4, 3, 'one', 9)).toBe(false)
    expect(validButton(menu, 1, 2, 4, 'one', 9)).toBe(false)
    const data = { amount: '300', description: 'private' }
    expect(values(data, true, name => name)).toEqual([])
    expect(values(data, false, name => name)).toEqual(['amount 300'])
})

test('group is ignored before Redis and unavailable dialogs do not advance to payment entry', async () => {
    const bot = createBot('fixture')
    bot.botInfo = {
        id: 101, is_bot: true, first_name: 'Fixture', username: 'fixture_bot',
        can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
        can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false,

    }
    const calls: string[] = []
    bot.api.config.use(async (_previous, method) => {
        calls.push(method)
        return { ok: false, error_code: 403, description: 'fixture' }
    })
    const read = spyOn(DialogStore.prototype, 'read').mockRejectedValue(new DialogUnavailable())
    const message = { text: '/ask', message_id: 1, date: 1, from: { id: 5, first_name: 'F', is_bot: false } }
    try {
        await bot.handleUpdate({ update_id: 1, message: { ...message, chat: { id: -1, type: 'group', title: 'Group' } } })
        expect(read).not.toHaveBeenCalled()
        await expect(bot.handleUpdate({ update_id: 2, message: {
            ...message, chat: { id: 5, type: 'private', first_name: 'F' }
        } })).rejects.toThrow('403: fixture')
        expect(calls).toEqual(['sendMessage'])
    } finally { read.mockRestore() }
})
