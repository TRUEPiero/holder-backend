import { errorSchema } from "@schemas/error";
import { t } from 'elysia';
import { TransactionDetail, ResponseGrouped, ResponseObject, ResponseObjects, Tag, TypesUnion } from "./types";

const id = t.Integer({ minimum: 1, maximum: 2147483647 })
const selection = {
    categoryId: t.Optional(t.Nullable(id)),
    tagIds: t.Optional(t.Array(id, { maxItems: 10, uniqueItems: true }))
}
const classification = t.Object({
    version: t.Integer(),
    category: t.Nullable(t.Object({ id, title: t.String(), parentId: t.Nullable(id), archived: t.Boolean() })),
    tags: t.Array(t.Object({ id, title: t.String() }))
})

export const historyItem = t.Object({
    ...TransactionDetail.properties, classification, createdAt: t.Date(),
    cancellationStatus: t.Union([t.Literal('active'), t.Literal('cancelled'), t.Literal('compensation')]),
    originalId: t.Nullable(id), compensationId: t.Nullable(id),
    operationKind: t.Union([t.Literal('income'), t.Literal('expense'), t.Literal('transfer'), t.Literal('compensation'), t.Literal('unknown')]),
    sourceCashboxId: t.Nullable(id), destinationCashboxId: t.Nullable(id),
    amountExact: t.String(), canRepeat: t.Boolean()
})

export const schema = {
    classify: {
        params: t.Object({ pid: id, cid: id, tid: id }),
        body: t.Object({ version: t.Integer({ minimum: 0, maximum: 2147483647 }), ...selection }),
        response: { 200: t.Object({ data: classification }), ...errorSchema }
    },
    getByCashbox: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number()
        }),
        response: {
            200: t.Object({
                data: t.Array(historyItem),
                nextCursor: t.Optional(t.Nullable(t.String()))
            }),
            ...errorSchema
        },
        query: t.Partial(t.Object({
            paged: t.BooleanString(),
            cursor: t.String({ minLength: 1, maxLength: 512 }),
            limit: t.Integer({ minimum: 1 }),
            tag: t.Number(),
            start: t.Date(),
            end: t.Date()
        })),
        detail: {
            tags: ['Транзации'],
            description: 'История счёта. Для длинной истории используйте paged=true и передавайте nextCursor как cursor с теми же фильтрами до null. Без параметров пагинации возвращается вся история.'
        }
    },
    getTags: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number()
        }),
        query: t.Partial(t.Object({
            start: t.Date(),
            end: t.Date()
        })),
        response: {
            200: ResponseGrouped,
            ...errorSchema
        },
        detail: {
            tags: ['Транзации'],
            description: 'Получить теги операций по счету'
        }
    },
    transfer: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number()
        }),
        body: t.Object({
            to: t.Number(),
            amount: t.Union([t.Number(), t.String({ maxLength: 100 })]),
            tag: t.Optional(Tag),
            description: t.Optional(t.String())
        }, { additionalProperties: true }),
        response: {
            200: ResponseObjects,
            ...errorSchema
        },
        detail: {
            tags: ['Транзации'],
            description: 'Перевод между счетами'
        }
    },
    external: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number()
        }),
        body: t.Object({
            amount: t.Union([t.Number(), t.String({ maxLength: 100 })]),
            type: TypesUnion,
            ...selection,
            tag: t.Optional(Tag),
            description: t.Optional(t.String())
        }),
        response: {
            200: ResponseObject,
            ...errorSchema
        },
        detail: {
            tags: ['Транзации'],
            description: 'Внешняя операция'
        }
    },
    cancel: {
        params: t.Object({
            pid: t.Number(),
            cid: t.Number(),
            tid: t.Number(),
        }),
        response: {
            200: ResponseObjects,
            ...errorSchema
        },
        detail: {
            tags: ['Транзации'],
            description: 'Отмена транзации'
        }
    }
}
