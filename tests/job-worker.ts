import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { runPeriod } = await import('../modules/events/src/jobs')
const { default: db } = await import('../src/common/prisma')
await runPeriod(process.argv[2], new Date(0), {
    async execute(tx) {
        await tx.events.update({where: {id: Number(process.argv[3])}, data: {priority: {increment: 1}}})
    }
})
await db.$disconnect()
