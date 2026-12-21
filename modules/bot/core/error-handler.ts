import { GrammyError, HttpError, type BotError, type Context } from "grammy";

export function errorHandler({ ctx, error }: BotError<Context>) {
    const category = error instanceof GrammyError ? 'API_REJECTED'
        : error instanceof HttpError ? 'NETWORK_FAILED' : 'UPDATE_FAILED'
    console.error('[bot]', ctx.update.update_id, category)
}
