import { test, expect, afterAll } from 'bun:test'
import { assertTestTargets } from './guard'
assertTestTargets(process.env)
const { Confirmations } = await import('../modules/user/src/common/services/confirmation')
const { default: db } = await import('../src/common/prisma')
const { ConfirmationRepository } = await import('../modules/user/src/common/repositories/confirmation')
const { Transactions } = await import('../src/repositories/transactions')
const codes = new Confirmations(new ConfirmationRepository(db), new Transactions(db))
afterAll(() => db.$disconnect())

async function fixture() {
    const target = { purpose: 'reset' as const, address: crypto.randomUUID() }
    let code = ''
    await codes.issue(target, 'test', async value => { code = value })
    return { target, code, check: (input = code) => codes.consume(target, input, async () => true) }
}

test('T07.1 one winner, failed action rolls back', async () => {
    const { target, code, check } = await fixture()
    await expect(codes.consume(target, code, async () => { throw Error('rollback') })).rejects.toThrow('rollback')
    const results = await Promise.allSettled([check(), check()])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
})
test('T07.2 cooldown, attempt limit, scope and expiration', async () => {
    const { target, check, code } = await fixture()
    await expect(codes.issue(target, 'test', async () => {})).rejects.toThrow('RATE_LIMIT')
    await expect(codes.verifyRegistration(target.address, code)).rejects.toThrow('INVALID_CONFIRMATION')
    for (let i = 0; i < 5; i++) await expect(check('wrong')).rejects.toThrow('INVALID_CONFIRMATION')
    await expect(check()).rejects.toThrow('INVALID_CONFIRMATION')
    const expired = await fixture()
    await db.confirmation.updateMany({ data: { expires: new Date(0) } })
    await expect(expired.check()).rejects.toThrow('INVALID_CONFIRMATION')
})
