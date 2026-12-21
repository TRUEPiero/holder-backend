import { Elysia } from 'elysia'
import { probes as defaults } from '../../modules/containers/health'

export function health(probes: (() => PromiseLike<unknown>)[] = defaults) {
    let pending: Promise<boolean> | undefined

    function ready() {
        if (pending) return pending
        pending = new Promise<boolean>(resolve => {
            const timer = setTimeout(() => resolve(false), 2000)
            // A timeout ends the HTTP wait, not the database or Redis call.
            // Keep returning 503 until all outstanding probes actually settle.
            const checks = probes.map(async check => check())
            void Promise.allSettled(checks).then(results => {
                clearTimeout(timer)
                pending = undefined
                resolve(results.every(result => result.status === 'fulfilled'))
            })
        })
        return pending
    }

    return new Elysia()
        .get('/health/live', () => ({ live: true }))
        .get('/health/ready', async ({ set }) => {
            const ok = await ready()
            if (!ok) set.status = 503
            return { ready: ok }
        })
}
