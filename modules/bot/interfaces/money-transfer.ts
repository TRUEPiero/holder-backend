import { BotContext } from "../core/context"
import { container } from "../../containers"

const { transferService } = container

interface MoneyTransfer {
    transferService: typeof transferService

    moneyTransfer(ctx: BotContext): Promise<Awaited<ReturnType<typeof transferService.transferWithExternal> | ReturnType<typeof transferService.transferMoneyBetweenCashbox>>>
    getCorrectCashboxes(ctx: BotContext, data: {type: 'income' | 'expense', itemId?: number}): [number, number | undefined]
    
} 


export {
    MoneyTransfer
}
