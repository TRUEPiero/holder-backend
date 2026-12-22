import { AppError } from '@common/errors'
import type { ProfileKey } from '../preferences'
import { lifetime, json, type Tx } from './runs'

export function conflict() {
    return new AppError('ASSISTANT_CONFLICT', 409, 'Refresh assistant data')
}
export function invalid() {
    return new AppError('ASSISTANT_INVALID', 422, 'Invalid assistant parameters')
}

export function digest(value: string) {
    return new Bun.CryptoHasher('sha256').update(value).digest('hex')
}

function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b))
            .map(([k, v]) => [k, canonical(v)]))
    return value
}

export class CommandRepository {
    async execute(tx: Tx, key: ProfileKey, route: string, token: string, input: object, now: Date,
        action: () => Promise<object>) {
        if (!token.trim() || token.length > 128) throw invalid()
        const scope = { ...key, route, keyHash: digest(token) }
        const hash = digest(JSON.stringify(canonical(input)))
        const previous = await tx.assistantCommand.findUnique({
            where: { userId_projectId_route_keyHash: scope }
        })
        if (previous && previous.expiresAt > now) {
            if (previous.digest !== hash) throw conflict()
            return previous.response
        }
        if (previous) await tx.assistantCommand.delete({ where: { id: previous.id } })
        const response = json(await action())
        const ttl = route === 'rules/preview' ? 1800000 : lifetime
        await tx.assistantCommand.create({ data: {
            ...scope, digest: hash, response, expiresAt: new Date(+now + ttl)
        } })
        return response
    }
}
