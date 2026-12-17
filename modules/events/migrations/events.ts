import db from '@common/prisma'
import events from './json/events.json'

export async function initializeEvents() {
    await db.$transaction(async tx => {
        await tx.$executeRaw`LOCK TABLE events IN SHARE ROW EXCLUSIVE MODE`
        for (const { schelude, ...event } of events) {
            const { entity, action } = event
            if (await tx.events.findFirst({ where: { entity, action } })) continue
            await tx.events.create({ data: { ...event, schedule: schelude } })
        }
    })
}

if (import.meta.main) await initializeEvents().finally(() => db.$disconnect())
