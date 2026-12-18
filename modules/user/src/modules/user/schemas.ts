import { t } from "elysia"
import { ResponseObject } from "../../common/types/user"
import { errorSchema } from "@schemas/error"

export const schema = {
    getUser: {
        detail: {
            description: 'Получить текущего пользователя',
            tags: ['Пользователи']
        },
        response: {
            200: ResponseObject,
            ...errorSchema
        }
    }, 
    updateUser: {
        body: t.Partial(
            t.Object({
                name: t.String(),
                password: t.String({ minLength: 8, maxLength: 256 })
            })
        ),
        detail: {
            description: 'Обновить пользователя',
            tags: ['Пользователи']
        },
        response: {
            200: ResponseObject, 
            ...errorSchema
        }
    },
    telegramStatus: {
        detail: { tags: ['Telegram'], description: 'Статус привязки и публичное имя бота без @' },
        response: {
            200: t.Object({ data: t.Object({ linked: t.Boolean(), botUsername: t.Nullable(t.String()) }) }),
            ...errorSchema
        }
    },
    unlinkTelegram: {
        body: t.Object({ confirm: t.Literal(true) }, { additionalProperties: false }),
        detail: { tags: ['Telegram'], description: 'Отвязать Telegram и отключить личные подписки' },
        response: { 200: t.Object({ data: t.Object({ linked: t.Boolean() }) }), ...errorSchema }
    },
    telegramLink: {
        body: t.Object({ confirmReplacement: t.Optional(t.Boolean()) }),
        response: { 200: t.Object({ data: t.Object({ token: t.String() }) }), ...errorSchema }
    },
    sendReset: {
        body: t.Object({ email: t.String({ format: 'email', maxLength: 254 }) }),
        response: { 200: t.Boolean(), ...errorSchema }
    },
    resetPassword: {
        body: t.Object({
            email: t.String({ format: 'email', maxLength: 254 }),
            verify_code: t.String({ maxLength: 64 }),
            password: t.String({ minLength: 8, maxLength: 256 })
        }),
        detail: {
            description: 'Сбросить пароль',
            tags: ['Пользователи']
        },
        response: {
            200: t.Boolean(),
            ...errorSchema
        }
    }
}
