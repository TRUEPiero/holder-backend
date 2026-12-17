import { errorSchema } from "@schemas/error";
import { t } from "elysia";
import { ResponseActive, ResponseObject, ResponseObjects } from "./types";

export const schema = {
    getActive: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number(),
        }),
        response: {
            200: ResponseActive,
            ...errorSchema
        },
        detail: {
            tags: ['Бюджет'],
            description: 'Активный бюджет и рекомендация на день по UTC',
        }
    },
    history: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number(),
        }),
        reponse: t.Object({
            200: ResponseObjects,
            ...errorSchema
        }),
        detail: {
            tags: ['Бюджет'],
            description: 'Получить историю бюджетов счета',
        }
    },
    create: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number(),
        }),
        body: t.Object({
            title: t.Optional(t.String()),
            description: t.Optional(t.String()),
            startDate: t.Date(),
            endDate: t.Date(),
            amount: t.Union([t.Number(), t.String({ maxLength: 100 })]),
        }),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Бюджет'],
            description: 'Создать бюджет счёта',
        }
    },
    update: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number(),
            bid: t.Number()
        }),
        body: t.Partial(t.Object({
            title: t.String(),
            description: t.String(),
            startDate: t.Date(),
            endDate: t.Date(),
            amount: t.Union([t.Number(), t.String({ maxLength: 100 })]),
            isActive: t.Boolean()
        })),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Бюджет'],
            description: 'Изменить бюджет счёта',
        }
    }
}
