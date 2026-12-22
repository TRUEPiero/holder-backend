import { AppError } from '@common/errors'
import { t } from 'elysia'
import { errorSchema } from '@schemas/error'

// Check before Elysia normalizes unknown keys away.
function checkKeys(value: unknown, allowed: string[]) {
    if (value && typeof value === 'object' && Object.keys(value).some(key => !allowed.includes(key)))
        throw new AppError('VALIDATION_ERROR', 422, 'Unexpected subscription field')
}

const params = t.Object({ pid: t.Integer({ minimum: 1, maximum: 2147483647 }) })
const version = t.Integer({ minimum: 0, maximum: 2147483646 })
const channel = t.Literal('telegram')
const event = t.Literal('posted')
const subscriptions = t.Array(t.Object({ channel, event }, { additionalProperties: false }), { maxItems: 1 })
export const operationGet = {
    params,
    response: { 200: t.Object({ data: t.Object({
        version, telegramLinked: t.Boolean(), channels: t.Array(channel), supportedEvents: t.Array(event), subscriptions
    }) }), ...errorSchema }
}
export const operationPut = {
    ...operationGet,
    transform({ body }: { body: unknown }) {
        checkKeys(body, ['version', 'subscriptions'])
        if (body && typeof body === 'object' && 'subscriptions' in body && Array.isArray(body.subscriptions))
            for (const item of body.subscriptions) checkKeys(item, ['channel', 'event'])
    },
    body: t.Object({ version, subscriptions }, { additionalProperties: false })
}

const schedule = { localTime: t.String({ maxLength: 5 }), zone: t.String({ maxLength: 80 }) }
export const dailyGet = {
    params,
    response: { 200: t.Object({ data: t.Object({
        version, enabled: t.Boolean(), telegramLinked: t.Boolean(), ...schedule
    }) }), ...errorSchema }
}
export const dailyPut = {
    ...dailyGet,
    transform({ body }: { body: unknown }) {
        const active = body && typeof body === 'object' && 'enabled' in body && body.enabled === true
        checkKeys(body, active ? ['version','enabled','zone','localTime'] : ['version','enabled'])
    },
    body: t.Union([
        t.Object({ version, enabled: t.Literal(true), ...schedule }, { additionalProperties: false }),
        t.Object({ version, enabled: t.Literal(false) }, { additionalProperties: false })
    ])
}
