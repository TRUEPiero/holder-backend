import { DecimalType } from "@shared-types/index"
import { t } from "elysia"
import { Cashbox } from "../cashbox/types"

type EntityParams = {
    title: string
    description: string
    amount: DecimalType
    cashboxId: number
    cashbox?: Cashbox
    startDate: Date
    endDate: Date
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

type createBody = {
    title?: string
    description?: string
    amount: number | string
    startDate: Date
    endDate: Date
}

type createData = {
    title?: string
    description?: string
    cashboxId: number,
    amount: DecimalType
    startDate: Date
    endDate: Date
    isActive?: boolean
}

type updateData = {
    title?: string
    description?: string
    amount?: DecimalType | number | string
    startDate?: Date
    endDate?: Date
    isActive?: boolean
}

type updateDataRepo = {
    title?: string;
    description?: string;
    amount?: DecimalType;
    startDate?: Date;
    endDate?: Date;
    isActive?: boolean;
}

const ResponseBudget = t.Object({
    title: t.String(),
    description: t.String(),
    amount: t.Union([t.Number(), t.String()]),
    cashboxId: t.Number(),
    startDate: t.Date(),
    endDate: t.Date(),
    isActive: t.Boolean()
})

const BudgetSummary = t.Object({
    ...ResponseBudget.properties,
    amount: t.String(),
    spent: t.String(),
    remaining: t.String(),
    usedPercent: t.String(),
    remainingDays: t.Integer({ minimum: 0 }),
    dailyRecommendation: t.Nullable(t.String())
})

const ResponseObject = t.Object({
    data: BudgetSummary
})

const ResponseActive = t.Object({
    data: t.Nullable(BudgetSummary)
})

const ResponseObjects = t.Object({
    data: t.Array(ResponseBudget)
})

export type {
    EntityParams,
    createData,
    createBody,
    updateData,
    updateDataRepo
}

export {
    ResponseObject,
    ResponseActive,
    ResponseObjects
}
