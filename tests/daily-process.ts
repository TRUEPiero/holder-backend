import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { schedule } = await import('../modules/bot/daily/queue')
const { deliver } = await import('../modules/bot/daily/delivery')
const { default: db } = await import('../src/common/prisma')
const now = new Date(process.argv[2])
await schedule(now)
// A competing planner may still be committing. As in production, an empty poll does no work.
const delivery = await db.dailyDelivery.findFirst({ where: { subscriptionId: Number(process.argv[3]) } })
if (delivery) await deliver(delivery.id, async () => { console.log('ACCEPTED') }, () => now)
await db.$disconnect()
