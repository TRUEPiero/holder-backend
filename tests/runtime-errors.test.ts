import { BotError, Context, Api } from 'grammy'
import { errorHandler as handleBotError } from '../modules/bot/core/error-handler'
import { expect, test } from 'bun:test'
import { Elysia, t } from 'elysia'
import { errorHandler } from '../src/plugins/errorHandler'

const marker = 'private-test-marker'
const app = new Elysia().onError(errorHandler)
    .post('/form', () => 'ok', { body: t.Object({ password: t.String({ minLength: 30 }) }) })
    .get('/period', () => 'ok', { query: t.Object({ start: t.String() }) })

test('B01 validation errors never echo input or schema', async () => {
    const form = (password: string) => new Request('http://localhost/form', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password })
    })
    for (const request of [form(marker), new Request('http://localhost/period?extra=' + marker)]) {
        const response = await app.handle(request)
        expect(response.status).toBe(422)
        const body = await response.text()
        expect(JSON.parse(body)).toMatchObject({ code: 'VALIDATION_ERROR', description: expect.any(String) })
        for (const key of [marker, 'found', 'schema']) expect(body).not.toContain(key)
    }
    expect(await (await app.handle(form(marker.repeat(3)))).text()).toBe('ok')
})

test('B02 HTTP and Telegram log only safe categories', async () => {
    const failure = new Error(marker, { cause: new Error(marker) })
    failure.name = marker
    const api = new Elysia().onError(errorHandler).get('/', () => { throw failure })
    const ctx = new Context({ update_id: 7 }, new Api('test'), {
        id: 1, is_bot: true, first_name: 'test', username: 'test',
        can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
        can_connect_to_business: false, has_main_web_app: false
    })
    const lines: unknown[][] = []
    const { log, warn, error } = console
    try {
        console.log = console.warn = console.error = (...args) => { lines.push(args) }
        const res = await api.handle(new Request('http://localhost/'))
        expect(res.status).toBe(500)
        expect(await res.text()).not.toContain(marker)
        handleBotError(new BotError(failure, ctx))
    } finally {
        Object.assign(console, { log, warn, error })
    }
    expect(lines).toEqual([['[http] INTERNAL_ERROR'], ['[bot]', 7, 'UPDATE_FAILED']])
})
