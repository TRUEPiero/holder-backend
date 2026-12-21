import { jobService } from '../../containers/jobs'
import { cron } from 'bun'
import { container } from '../../containers'
import { runPeriod, retryDue } from './jobs'
import { positiveInt } from '@common/limits'

const handlers = container.handlers
const jobs = new Map<string, { schedule: string, stop: () => void }>()
const report = () => console.error('[cron] schedule or database unavailable')

export async function refresh() {
    const active = await container.eventService.getActive()
    const keys = new Set(active.map(event => event.getKey()))
    for (const [key, job] of jobs) {
        if (keys.has(key)) continue
        job.stop()
        jobs.delete(key)
    }
    for (const event of active) {
        const key = event.getKey()
        const handler = handlers.get(key)
        if (!handler) continue
        const schedule = event.getSchedule()
        const old = jobs.get(key)
        if (old?.schedule !== schedule) {
            old?.stop()
            jobs.delete(key)
            try {
                const job = cron(schedule, () => {
                    const period = new Date(Math.floor(Date.now() / 60000) * 60000)
                    return runPeriod(key, period, handler).catch(report)
                })
                jobs.set(key, { schedule, stop: () => job.stop() })
            } catch {
                console.error('[cron] invalid schedule', key)
                continue
            }
        }
        await retryDue(key, handler)
    }
    return new Map([...jobs].map(([key, job]) => [key, job.schedule]))
}

export async function initCron() {
    const delay = positiveInt('SCHEDULE_REFRESH_SECONDS', 60) * 1000
    async function tick() {
        await refresh().catch(report)
        await jobService.pruneCompleted(new Date()).catch(() => console.warn('[cron] PRUNE_FAILED'))
        setTimeout(tick, delay).unref()
    }
    await tick()
}
