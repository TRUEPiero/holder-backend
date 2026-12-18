import { container } from '../../containers'
import { telegram } from '../../containers/telegram'
import type { Send } from './delivery-service'
import { available, recover, schedule, startPlanner } from './queue'

const sendDaily: Send = (recipient, text) => telegram().sendDaily(recipient, text)
export const deliver = container.dailyDelivery.deliver.bind(container.dailyDelivery)

export function startDailyWorker(send: Send = sendDaily) {
    const planner = startPlanner()
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
        try {
            const now = new Date()
            await recover(now)
            const due = await available(now)
            if (due.length) console.info('[daily] due', due.length, 'lagMs', +now - +due[0].nextAttemptAt)
            for (const { id } of due) {
                if (stopped) return
                await deliver(id, send)
            }
        } catch { console.warn('[daily] POLL_FAILED') }
        if (!stopped) timer = setTimeout(() => { active = poll() }, 5000).unref()
    }
    const initial = schedule(new Date()).catch(() => console.warn('[daily] PLAN_FAILED'))
    let active = initial.then(() => {
        if (!stopped) return poll()
    })
    return async () => {
        stopped = true
        planner.stop()
        clearTimeout(timer)
        await active
    }
}
