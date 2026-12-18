import type { RedisClientType } from 'redis'
import type { SessionData } from './context'

export class DialogStore {
    constructor(private readonly redis: RedisClientType, private readonly ttl: number) {}

    async read(key: string): Promise<SessionData | undefined> {
        const data = await this.redis.get(key)
        return data ? JSON.parse(data) : undefined
    }

    async write(key: string, data: SessionData) {
        await this.redis.set(key, JSON.stringify(data), { EX: this.ttl })
    }

    async delete(key: string) {
        await this.redis.del(key)
    }
}
