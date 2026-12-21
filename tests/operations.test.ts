import { test, expect, afterAll } from 'bun:test'
import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis, initRedis } = await import('../src/common/redis')
await initRedis()
afterAll(async () => {
    getRedis().destroy()
    await db.$disconnect()
})

test('T24 repeated initialization preserves conflicting keys and creates no demo users', async () => {
    const { initializeSettings } = await import('../modules/project/migrations/project_settings')
    const { initializeEvents } = await import('../modules/events/migrations/events')
    const users = await db.user.count()
    const where = { code_target: {code: 'string', target: 'project' as const} }
    const row = await db.settingDefinition.upsert({where, update: {}, create: {
        ...where.code_target, type: 'string', value: 'custom', title: 'Custom'
    }})
    for (let i = 0; i < 2; i++) {
        expect(await initializeSettings()).toContain('string')
        await initializeEvents()
    }
    expect(await db.settingDefinition.findUnique({where})).toEqual(row)
    expect(await db.events.count({where: {entity: 'budget', action: 'deactivateExpired'}})).toBe(1)
    expect(await db.user.count()).toBe(users)
})

test('T25 HTTP readiness and liveness', async () => {
    const { health } = await import('../src/plugins/health')
    const bad = async () => { throw Error('private') }
    const good = async () => true
    for (const probes of [undefined, [bad, good], [good, bad]]) {
        const app = health(probes)
        const get = (path: string) => app.handle(new Request('http://localhost/health/' + path))
        expect((await get('live')).status).toBe(200)
        const ready = await get('ready')
        expect(ready.status).toBe(probes ? 503 : 200)
        expect(await ready.json()).toEqual({ready: !probes})
    }
})

test('T18/T21 two processes, restart, legacy schedule and bounded retry', async () => {
    const { refresh } = await import('../modules/events/src/cron')
    const { runPeriod } = await import('../modules/events/src/jobs')
    const event = await db.events.findFirstOrThrow({where: {action: 'deactivateExpired'}})
    const key = 'budget.deactivateExpired'
    expect((await refresh()).get(key)).toBe(event.schedule)
    await db.$executeRaw`UPDATE events SET schelude='0 4 * * *' WHERE id=${event.id}`
    expect((await refresh()).get(key)).toBe('0 4 * * *')
    await db.events.update({where: {id: event.id}, data: {active: false}})
    expect((await refresh()).has(key)).toBe(false)
    const job = crypto.randomUUID()
    const worker = () => Bun.spawn(['bun', 'tests/job-worker.ts', job, String(event.id)], {stderr: 'inherit'}).exited
    for (let i = 0; i < 2; i++) expect(await Promise.all([worker(), worker()])).toEqual([0,0])
    expect((await db.events.findUniqueOrThrow({where:{id:event.id}})).priority).toBe(event.priority + 1)
    expect((await db.jobRun.findFirstOrThrow({where:{job}})).completedAt).toBeTruthy()
    await db.events.update({where: {id:event.id}, data: {active:true, schedule:event.schedule, priority:event.priority}})
    const where = {job: job + '-fail'}
    for (let i = 0; i < 4; i++) {
        await db.jobRun.updateMany({where, data: {leaseUntil:new Date(0)}})
        await runPeriod(where.job, new Date(0), {async execute() { throw Error('private') }})
    }
    expect(await db.jobRun.findFirst({where})).toMatchObject({attempts:3, lastError:'HANDLER_FAILED'})
}, 20000)

test('T19/T26 dialog isolation, expiration and menu', async () => {
    const { dialogStore, dialogKey } = await import('../modules/bot/core/dialogs')
    const { MenuKeyboard } = await import('../modules/bot/keyboards/menu')
    const data = {user_id:1, project_id:2, cashbox_id:3, member_id:0, transaction_id:0,
        entityData:{amount:'12'}, history:[{type:'page' as const, id:2}]}
    await dialogStore(1).write(dialogKey(1,1)!, data)
    expect(await dialogStore().read(dialogKey(1,1)!)).toEqual(data)
    for (const k of [dialogKey(2,1), dialogKey(1,2)]) expect(await dialogStore().read(k!)).toBeUndefined()
    await Bun.sleep(1100)
    expect(await dialogStore().read(dialogKey(1,1)!)).toBeUndefined()
    const menu = JSON.stringify([MenuKeyboard.memberMenu(),MenuKeyboard.transactionMenu(),MenuKeyboard.mainMenu()])
    expect(menu).not.toMatch(/member_delete|member_set_role|transaction_repeat|user_settings/)
    expect(menu).toContain('transaction_delete')
})

test('B09 retention fences replay and preserves leases, retries and the 90-day boundary', async () => {
    const { jobService } = await import('../modules/containers/jobs')
    const job = crypto.randomUUID()
    const now = new Date()
    const boundary = new Date(+now - 90 * 86400000)
    const old = new Date(+boundary - 1000)
    const retry = new Date(+old - 2000)
    const active = new Date(+old - 1000)
    const leaseUntil = new Date(0)
    await db.jobRun.createMany({ data: [
        { job, period: old, leaseUntil, completedAt: old },
        { job, period: boundary, leaseUntil, completedAt: boundary },
        { job, period: retry, leaseUntil },
        { job, period: active, leaseUntil: new Date(+now + 60000) }
    ] })
    const prune = () => jobService.pruneCompleted(now)
    await Promise.all([prune(), prune()])
    expect(await db.jobRun.count({ where: { job } })).toBe(3)
    expect(await db.jobRetention.findUnique({ where: { job } })).toMatchObject({ through: old })
    const calls: Date[] = []
    const run = (period: Date) => jobService.runPeriod(job, period, {
        async execute() { calls.push(period) }
    })
    await Promise.all([run(old), run(old), run(active), run(boundary)])
    expect(calls).toEqual([])
    await run(retry)
    await run(now)
    expect(calls).toEqual([retry, now])
    expect(await db.jobRun.count({ where: { job, period: old } })).toBe(0)
})

test('B10 concurrent readiness requests share a hung probe and recover', async () => {
    const { health } = await import('../src/plugins/health')
    let calls = 0
    const blocked = Promise.withResolvers<void>()
    const app = health([async () => {
        if (++calls === 1) await blocked.promise
    }])
    const get = (probe = 'ready') => app.handle(new Request('http://localhost/health/' + probe))
    const start = performance.now()
    const requests = Array.from({ length: 20 }, () => get())
    expect((await get('live')).status).toBe(200)
    const responses = await Promise.all(requests)
    expect(responses.every(response => response.status === 503)).toBe(true)
    expect(performance.now() - start).toBeLessThan(3500)
    expect((await get()).status).toBe(503)
    expect(calls).toBe(1)
    blocked.resolve()
    await Bun.sleep(10)
    expect((await get()).status).toBe(200)
    expect(calls).toBe(2)
}, 6000)
