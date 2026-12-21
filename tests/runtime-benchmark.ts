import { assertTestTargets } from './guard'
import { HistoryRepository } from '../modules/project/src/modules/transaction/repositories/history'
import { dailyBalances } from '../modules/project/src/modules/project/analytics/repository'
import { parseAnalytics } from '../modules/project/src/modules/project/analytics/contract'

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const owner = await db.user.create({ data: {
    name: 'Benchmark', email: crypto.randomUUID() + '@example.test', password: 'disabled'
} })
const project = await db.project.create({ data: { title: 'Bench', ownerId: owner.id } })
const box = await db.cashbox.create({ data: {
    title: 'Bench', projectId: project.id, createdAt: new Date('2024-01-01')
} })
const history = new HistoryRepository(db)

async function measure(label: string, read: () => Promise<unknown>) {
    const times = []
    const bytes = Buffer.byteLength(JSON.stringify(await read()))
    for (let i = 0; i < 20; i++) {
        const start = performance.now()
        JSON.stringify(await read())
        times.push(performance.now() - start)
    }
    const p95 = Math.ceil(times.sort((a,b) => a - b)[18])
    console.info(label, { bytes, p95, maxRSS: process.resourceUsage().maxRSS })
}

async function seed(size: number) {
    for (let offset = 0; offset < size; offset += 1000) {
        await db.transaction.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({
            cashboxId: box.id, authorId: owner.id, type: 'income' as const, amount: '1.23',
            createdAt: new Date(Date.UTC(2024, 0, 1 + i % 366))
        })) })
    }
}

try {
    if (Bun.argv[2] === 'history') {
        for (const count of [1000, 50000]) {
            await seed(count === 1000 ? count : count - 1000)
            const read = (paged: boolean, cursor?: string) =>
                history.history(project.id, box.id, { paged, limit: paged ? 200 : undefined, cursor })
            await measure('page-' + count, () => read(true))
            await measure('full-' + count, () => read(false))
            const ids = new Set((await read(false)).data.map(row => row.id))
            if (ids.size !== count) throw Error('Incomplete history')
            let cursor: string | undefined
            do {
                const page = await read(true, cursor)
                for (const row of page.data) if (!ids.delete(row.id)) throw Error('Unexpected ID')
                cursor = page.nextCursor ?? undefined
            } while (cursor)
            if (ids.size) throw Error('Missing rows')
        }
    } else {
        await seed(1000)
        for (const days of [1, 31, 366]) {
            const filter = parseAnalytics(String(project.id), {
                start: '2024-01-01T00:00:00Z', end: new Date(Date.UTC(2024, 0, days, 12)).toISOString()
            })
            await measure('days-' + days, () => db.$transaction(tx => dailyBalances(tx, filter)))
        }
    }
} finally {
    await db.$disconnect()
}
