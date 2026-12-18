import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const { container } = await import('../modules/containers')
const { default: db } = await import('../src/common/prisma')
await container.budgetDelivery.deliver(Number(Bun.argv[2]), async () => { console.info('mock-send') })
await db.$disconnect()
