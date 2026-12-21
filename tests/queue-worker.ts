import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { dailyQueue } = await import('../modules/containers/daily-queue')
const { container } = await import('../modules/containers')
const now = new Date(Bun.argv[2])
try {
    if (Bun.argv[3] === 'first-batch') {
        await db.$transaction(tx => dailyQueue.plan(tx, now))
    } else {
        await Promise.all([dailyQueue.schedule(now), container.recurringRunner.tick(now)])
    }
} finally {
    await db.$disconnect()
}
