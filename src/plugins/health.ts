import { Elysia } from 'elysia'
import { probes as defaults } from '../../modules/containers/health'

export function health(probes: (() => PromiseLike<unknown>)[] = defaults) {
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
