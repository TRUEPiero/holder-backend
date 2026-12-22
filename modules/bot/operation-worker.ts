import { container } from '../containers'
import { telegram } from '../containers/telegram'

export function startOperationWorker() {
    let stopped = false
    let nextMetrics = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const worker = container.operationWorker
    async function poll() {
        try {
            await worker.poll((recipient, text) => telegram().sendDaily(recipient, text))
            if (Date.now() >= nextMetrics) {
                nextMetrics = Date.now() + 60000
                const metrics = await worker.metrics()
                if (metrics.length) console.info('[operation-alerts]', metrics)
            }
        } catch {
            console.warn('[operation-alerts] POLL_FAILED')
        }
        if (!stopped) timer = setTimeout(() => { active = poll() }, 5000).unref()
    }
    let active = poll()
    return async () => {
        stopped = true
        clearTimeout(timer)
        await active
    }
}
