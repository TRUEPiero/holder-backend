import { errorSchema } from "@schemas/error";
import {t} from 'elysia';
import { ResponseObject, ResponseObjects } from "./types";

const id = t.Integer({ minimum: 1, maximum: 2147483647 })

export const schema = {
    roles: {
        params: t.Object({ pid: id }),
        response: {
            200: t.Object({ data: t.Array(t.Object({ id, name: t.String(), isDefault: t.Boolean() })) }),
            ...errorSchema
        },
        detail: { tags: ['Участники'], description: 'Доступные для назначения роли проекта' }
    },
    getByProject: {
        params: t.Object({
            pid: t.Number()
        }),
        response: {
            200: ResponseObjects,
            ...errorSchema
        },
        detail: {
            tags: ['Участники'],
            desctiprion: 'Получить участников проекта'
        }
    },
    invite: {    
        params: t.Object({
            pid: t.Number()
        }),
        body: t.Object({
            email: t.String({ format: 'email', maxLength: 254 })
        }),
        response: t.Boolean(),
        detail: {
            tags: ['Участники'],
            desctiprion: 'Отправить приглашение'
        }
    },

    accept: {
        params: t.Object({
            pid: t.Number()
        }),
        body: t.Object({
            code: t.String()
        }),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Участники'],
            desctiprion: 'Принять приглашение'
        }
    },

    updateRole: {
        params: t.Object({ pid: id, mid: id }),
        body: t.Object({ roleId: id }),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Участники'],
            desctiprion: 'Обновить роль участника'
        }
    },

    delete: {
        params: t.Object({
            pid: t.Number(),
            mid: t.Number()
        }),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Участники'],
            desctiprion: 'Удалить участника'
        }
    }
}
