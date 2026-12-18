import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { container } = await import('../modules/containers')
const { default: db } = await import('../src/common/prisma')
const row = await db.budgetSchedule.findUniqueOrThrow({ where: { id: Number(Bun.argv[2]) } })
await container.recurringRunner.run(row, new Date(Bun.argv[3]))
await db.$disconnect()
