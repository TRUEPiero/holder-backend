import { Elysia } from 'elysia'
import db from '@common/prisma'
import { getRedis } from '@common/redis'

export function health(probes: (() => PromiseLike<unknown>)[] = [
    () => db.$queryRaw`SELECT 1`,
    () => getRedis().ping()
]) {
    return new Elysia()
        .get('/health/live', () => ({ live: true }))
        .get('/health/ready', async ({ set }) => {
            try {
                await Promise.race([
                    Promise.all(probes.map(check => check())),
                    Bun.sleep(2000).then(() => { throw new Error('timeout') })
                ])
                return { ready: true }
            } catch {
                set.status = 503
                return { ready: false }
            }
        })
}
