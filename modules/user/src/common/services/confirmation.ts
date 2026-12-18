import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { Transactions } from '../../../../../src/repositories/transactions'
import type { ConfirmationRepository } from '../repositories/confirmation'
import { AppError } from '@common/errors'

type Tx = Prisma.TransactionClient
type Purpose = 'register' | 'reset' | 'invite' | 'telegram' | 'signup'
type Target = { purpose: Purpose, address: string, projectId?: number }

function positive(name: string, fallback: number) {
    const n = Number(process.env[name] ?? fallback)
    if (!Number.isSafeInteger(n) || n < 1 || n > 31536000) throw new Error('Invalid ' + name)
    return n
}

const ttl = {
    register: positive('REGISTER_TTL_SECONDS', 600),
    signup: positive('REGISTER_TTL_SECONDS', 600),
    reset: positive('RESET_TTL_SECONDS', 600),
    invite: positive('INVITE_TTL_SECONDS', 86400),
    telegram: positive('TELEGRAM_LINK_TTL_SECONDS', 300)
}
const attempts = positive('VERIFY_ATTEMPTS', 5)
const cooldown = positive('RESEND_SECONDS', 60)
const hourly = positive('SEND_LIMIT_HOUR', 5)
const sourceLimit = positive('SOURCE_LIMIT_HOUR', 60)

function digest(...parts: string[]) {
    const secret = process.env.CONFIRMATION_SECRET || process.env.JWT_SECRET
    if (!secret) throw new Error('Missing confirmation secret')
    return createHmac('sha256', secret).update(JSON.stringify(['holder-confirm', ...parts])).digest('hex')
}

function key(t: Target) {
    return digest(t.purpose, t.address, String(t.projectId ?? ''))
}

function reject() {
    return new AppError('INVALID_CONFIRMATION', 422, 'Invalid or expired confirmation')
}

export class Confirmations {
    constructor(private readonly repo: ConfirmationRepository, private readonly transactions: Transactions) {}

    private async limit(tx: Tx, bucket: string, max: number, delay = 0) {
        await this.repo.lock(tx, bucket)
        const now = Date.now()
        const previous = await this.repo.rate(tx, bucket)
        const recent = (previous?.sent ?? []).filter(date => date.getTime() > now - 3600000)
        if (recent.length >= max || (delay && recent.some(date => date.getTime() > now - delay * 1000)))
            throw new AppError('RATE_LIMIT', 429, 'Try again later')
        const sent = [...recent, new Date(now)]
        await this.repo.saveRate(tx, bucket, sent)
    }

    async issue(target: Target, source: string, deliver: (secret: string) => Promise<void>, version = 0) {
        const id = key(target)
        const code = target.purpose === 'telegram' ? randomBytes(32).toString('base64url') : randomInt(100000, 1000000).toString()
        const hash = digest(id, code)
        await this.transactions.run(async tx => {
            await this.limit(tx, digest('source', source), sourceLimit)
            await this.limit(tx, digest('address', target.address.toLowerCase()), hourly, cooldown)
            await this.repo.lock(tx, id)
            const values = { hash, version, attempts: 0, expires: new Date(Date.now() + ttl[target.purpose] * 1000) }
            await this.repo.save(tx, id, values)
        })
        try {
            await deliver(code)
        } catch {
            await this.repo.discard(id, hash)
            throw new AppError('DELIVERY_FAILED', 503, 'Delivery unavailable')
        }
        return true
    }

    async consume<T>(target: Target, code: string, action: (tx: Tx, version: number) => Promise<T>) {
        const id = key(target)
        const result = await this.transactions.run(async tx => {
            await this.repo.lock(tx, id)
            const record = await this.repo.get(tx, id)
            if (!record || record.expires.getTime() <= Date.now() || record.attempts >= attempts) return null
            if (!timingSafeEqual(Buffer.from(record.hash), Buffer.from(digest(id, code)))) {
                // Commit the failed attempt before returning the error to the caller.
                await this.repo.failedAttempt(tx, id)
                return null
            }
            await this.repo.remove(tx, id)
            return { value: await action(tx, record.version) }
        })
        if (!result) throw reject()
        return result.value
    }

    async revokeTelegram(userId: number, unlink: (tx: Tx) => Promise<void>) {
        const id = key({ purpose: 'telegram', address: 'tg:' + userId })
        await this.transactions.run(async tx => {
            // Serialize unlink with both redemption and replacement of a pending link.
            await this.repo.lock(tx, id)
            if (await this.repo.get(tx, id)) await this.repo.remove(tx, id)
            await unlink(tx)
        })
    }

    async verifyRegistration(email: string, code: string) {
        return this.consume({ purpose: 'register', address: email }, code, async tx => {
            const id = key({ purpose: 'signup', address: email })
            const verifyToken = crypto.randomUUID()
            const data = { hash: digest(id, verifyToken), expires: new Date(Date.now() + ttl.signup * 1000), attempts: 0 }
            await this.repo.save(tx, id, data)
            return { email, verifyToken }
        })
    }
}
