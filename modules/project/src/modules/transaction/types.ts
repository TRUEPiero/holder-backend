import { TransactionType } from '@prisma/client';
import {t} from 'elysia';

type TransactionTypes = TransactionType

type Query = {
    paged?: boolean
    cursor?: string
    limit?: number
    tag?: number,
    start?: Date,
    end?: Date
}

type Transaction = import('@prisma/client').Transaction & { tag?: import('@prisma/client').TransactionTag | null }

type TransactionTag = Partial<Pick<import('@prisma/client').TransactionTag, 'id' | 'title'>>


type ParamsBetween = {
    amount: number | string,
    description?: string,
    to: number,
    tag?: {
        id?: number
        title?: string
    }
}

type ParamsExternal = {
    categoryId?: number | null
    tagIds?: number[]
    amount: number | string,
    description?: string,
    type: TransactionTypes
    tag?: {
        id?: number
        title?: string
    }
}

const TypesUnion = t.Union([
    t.Literal("income"),
    t.Literal("expense")
]);

const transaction = t.Object({
    id: t.Number(),
    amount: t.Any(),
    description: t.Nullable(t.String()),
    tagId: t.Nullable(t.Number()),
})

const Tag = t.Object({
    id: t.Optional(t.Number()),
    title: t.Optional(t.String({
        minLength: 1
    })),
    transactions: t.Optional(
        t.Array(transaction)
    ),
    amount: t.Optional(t.Any())
})

const TransactionDetail = t.Object({
    id: t.Number(),
    amount: t.Any(),
    description: t.Nullable(t.String()),
    type: TypesUnion,
    tag: t.Nullable(Tag),
    cashboxId: t.Number(),
    authorId: t.Number()
})

const ResponseTag = t.Object({
    data: t.Nullable(Tag)
})

const ResponseTags = t.Object({
    data: t.Array(Tag)
})

const ResponseObject = t.Object({
    data: TransactionDetail
})

const ResponseObjects = t.Object({
    data: t.Array(TransactionDetail),
    nextCursor: t.Optional(t.Nullable(t.String()))
})

const ResponseGrouped = t.Object({
    data: t.Record(
        t.String(), t.Array(Tag)
    )
})

export type {
    Query,
    Transaction,
    TransactionTag,
    TransactionTypes,
    ParamsBetween,
    ParamsExternal,
}

export {
    Tag,
    TypesUnion,
    transaction,
    TransactionDetail,
    ResponseObject,
    ResponseObjects,
    ResponseTag,
    ResponseTags,
    ResponseGrouped
}
