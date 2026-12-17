import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import db from '@common/prisma'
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

async function lock(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`
}

async function limit(tx: Tx, bucket: string, max: number, delay = 0) {
    await lock(tx, bucket)
    const now = Date.now()
    const previous = await tx.confirmationLimit.findUnique({ where: { bucket } })
    const recent = (previous?.sent ?? []).filter(date => date.getTime() > now - 3600000)
    if (recent.length >= max || (delay && recent.some(date => date.getTime() > now - delay * 1000)))
        throw new AppError('RATE_LIMIT', 429, 'Try again later')
    const sent = [...recent, new Date(now)]
    await tx.confirmationLimit.upsert({ where: { bucket }, create: { bucket, sent }, update: { sent } })
}

export class Confirmations {
    async issue(target: Target, source: string, deliver: (secret: string) => Promise<void>, version = 0) {
        const id = key(target)
        const code = target.purpose === 'telegram' ? randomBytes(32).toString('base64url') : randomInt(100000, 1000000).toString()
        const hash = digest(id, code)
        await db.$transaction(async tx => {
            await limit(tx, digest('source', source), sourceLimit)
            await limit(tx, digest('address', target.address.toLowerCase()), hourly, cooldown)
            await lock(tx, id)
            const values = { hash, version, attempts: 0, expires: new Date(Date.now() + ttl[target.purpose] * 1000) }
            await tx.confirmation.upsert({ where: { id }, create: { id, ...values }, update: values })
        })
        try {
            await deliver(code)
        } catch {
            await db.confirmation.deleteMany({ where: { id, hash } })
            throw new AppError('DELIVERY_FAILED', 503, 'Delivery unavailable')
        }
        return true
    }

    async consume<T>(target: Target, code: string, action: (tx: Tx, version: number) => Promise<T>) {
        const id = key(target)
        const result = await db.$transaction(async tx => {
            await lock(tx, id)
            const record = await tx.confirmation.findUnique({ where: { id } })
            if (!record || record.expires.getTime() <= Date.now() || record.attempts >= attempts) return null
            if (!timingSafeEqual(Buffer.from(record.hash), Buffer.from(digest(id, code)))) {
                // Commit the failed attempt before returning the error to the caller.
                await tx.confirmation.update({ where: { id }, data: { attempts: { increment: 1 } } })
                return null
            }
            await tx.confirmation.delete({ where: { id } })
            return { value: await action(tx, record.version) }
        })
        if (!result) throw reject()
        return result.value
    }

    async verifyRegistration(email: string, code: string) {
        return this.consume({ purpose: 'register', address: email }, code, async tx => {
            const id = key({ purpose: 'signup', address: email })
            const verifyToken = crypto.randomUUID()
            const data = { hash: digest(id, verifyToken), expires: new Date(Date.now() + ttl.signup * 1000), attempts: 0 }
            await tx.confirmation.upsert({ where: { id }, create: { id, ...data }, update: data })
            return { email, verifyToken }
        })
    }
}
