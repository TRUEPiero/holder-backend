import { getRedis } from '@common/redis'
import { positiveInt } from '@common/limits'
import type { SessionData } from './context'

export function dialogKey(chat?: number, from?: number) {
    return chat && from ? 'dialog:' + chat + ':' + from : undefined
}

export function dialogStore(ttl = positiveInt('DIALOG_TTL_SECONDS', 86400, 2592000)) {
    const redis = getRedis()
    return {
        async read(key: string): Promise<SessionData | undefined> {
            const data = await redis.get(key)
            return data ? JSON.parse(data) : undefined
        },
        async write(key: string, data: SessionData) {
            await redis.set(key, JSON.stringify(data), { EX: ttl })
        },
        async delete(key: string) {
            await redis.del(key)
        }
    }
}
