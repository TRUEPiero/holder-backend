import { afterAll, expect, test } from 'bun:test'
import { assertTestTargets } from './guard'
import { AuthTokenService } from '../modules/user/src/common/services/token'
import { SessionService } from '../modules/user/src/common/services/session'
import { ProjectPolicy } from '../modules/project/src/policies/project.policy'
const { roles } = await Bun.file('modules/project/migrations/json/permissions.json').json()

assertTestTargets(process.env)
const { default: db } = await import('../src/common/prisma')
const { getRedis } = await import('../src/common/redis')
const { container } = await import('../modules/containers')
const redis = getRedis()
if (!redis.isOpen) await redis.connect()
afterAll(async () => {
    if (redis.isOpen) redis.destroy()
    await db.$disconnect()
})

test('T08.2 reject either non-test target before connecting', () => {
    for (const override of [
        { DATABASE_URL: 'postgresql://postgres:5432/db' },
        { REDIS_URL: 'redis://redis:6379' },
        { NODE_ENV: 'production' }
    ]) expect(() => assertTestTargets({ ...process.env, ...override })).toThrow('Refusing')
})

const owner = await db.user.create({ data: { name: 'Owner', email: 'owner@example.test', password: 'unused' } })
const user = await container.userService.getById(owner.id)
const project = await db.project.create({ data: { title: 'Test', ownerId: owner.id } })
const [a, b] = await Promise.all([100, 20].map(balance => db.cashbox.create({
    data: { title: String(balance), projectId: project.id, balance }
})))
const balances = async () => Promise.all([a, b].map(async box =>
    (await db.cashbox.findUniqueOrThrow({ where: { id: box.id } })).balance.toString()
))
const move = (to: number) => container.transferService.transferMoneyBetweenCashbox(
    project.id, a.id, { to, amount: 25 }, user
)

test('T08.1 transfer conserves funds and links both legs', async () => {
    const [expense, income] = await move(b.id)
    expect(await balances()).toEqual(['75', '45'])
    expect(await db.transfer.count({ where: { expenseId: expense.id, incomeId: income.id } })).toBe(1)
})

test('T08.1 missing destination rolls back debit', async () => {
    const before = await balances()
    const count = await db.transaction.count()
    await expect(move(-1)).rejects.toThrow()
    expect(await balances()).toEqual(before)
    expect(await db.transaction.count()).toBe(count)
})

test('T08.1 owner, editor, viewer and non-member', async () => {
    const model = await container.projectService.getById(project.id)
    expect(ProjectPolicy.can(model, user, 'transaction:create', 'all')).toBe(true)
    const access = (id: number) => ProjectPolicy.can(model, { getId: () => id } as typeof user, 'transaction:create', 'all')
    const members = ['editor', 'viewer'].map((name, i) => ({
        userId: owner.id + i + 1, role: { name, permissions: roles[name as keyof typeof roles] }
    }))
    const { spyOn } = await import('bun:test')
    const stub = spyOn(model, 'getMembers').mockReturnValue(members as ReturnType<typeof model.getMembers>)
    try {
        expect([1, 2, 3].map(offset => access(owner.id + offset))).toEqual([true, false, false])
    } finally { stub.mockRestore() }
})

test('T08.1 refresh rotation and revocation use Redis', async () => {
    const sessions = new SessionService(container.cacheService, new AuthTokenService({
        sign: ({ jti }: { jti?: string }) => jti ?? 'access'
    }))
    const { refresh } = await sessions.create(user)
    const next = await sessions.refresh(refresh, user)
    await expect(sessions.refresh(refresh, user)).rejects.toThrow()
    await sessions.revoke(next.jti)
    await expect(sessions.refresh(next.jti, user)).rejects.toThrow()
})
