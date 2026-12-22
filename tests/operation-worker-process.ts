import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { container } = await import('../modules/containers')
const { default: db } = await import('../src/common/prisma')
await container.operationWorker.deliver(Number(process.argv[2]), async () => { console.log('ACCEPTED') })
await db.$disconnect()
