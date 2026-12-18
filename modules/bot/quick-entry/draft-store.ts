import { randomBytes } from 'node:crypto'
import type { RedisClientType } from 'redis'
import type { Entry } from './parse'

export type Owner = { chatId: number, senderId: number, userId: number }
export type Selection = { projectId: number, cashboxId: number }
export type Draft = Selection & {
    favorite?: { id: number, version: number }
    choices?: number[]
    context: Selection
    update: number
    id: string
    revision: number
    entry: Entry
    state: 'pending' | 'processing' | 'done' | 'cancelled'
    expiresAt: number
}

const lifetime = 15 * 60

function prefix(owner: Owner) {
    return `quick:${owner.chatId}:${owner.senderId}:${owner.userId}:`
}

// One Redis command compares the whole observed revision and preserves the absolute deadline.
const replaceIfCurrent = `
    if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
    redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
    return 1
`

type Choice = Selection & { choices?: number[], context?: Selection, entry?: Entry }

export class DraftStore {
    constructor(private readonly redis: RedisClientType) {}

    async createDraft(owner: Owner, selection: Selection, entry: Entry, update: number, date: number,
        favorite?: Draft['favorite']) {
        const expiresAt = date + lifetime
        const now = Math.floor(Date.now() / 1000)
        if (date > now + 30 || expiresAt <= now) return null
        const { redis } = this
        const id = randomBytes(16).toString('base64url')
        const draft: Draft = { ...selection, context: selection, update, entry, favorite, id, revision: 0, state: 'pending', expiresAt }
        const key = prefix(owner)
        // Only the winner may issue buttons for this Telegram update.
        const claimed = await redis.set(key + 'update:' + update, id, { NX: true, EXAT: expiresAt })
        if (!claimed) return null
        await redis.set(key + id, JSON.stringify(draft), { EXAT: expiresAt })
        return draft
    }

    async readDraft(owner: Owner, id: string): Promise<Draft | null> {
        const stored = await this.redis.get(prefix(owner) + id)
        if (!stored) return null
        const draft: Draft = JSON.parse(stored)
        return draft.id === id && draft.expiresAt * 1000 > Date.now() ? draft : null
    }

    async transition(owner: Owner, draft: Draft, action: Choice | 'processing' | 'done' | 'cancelled') {
        if (draft.state !== (action === 'done' ? 'processing' : 'pending')) return null
        const next: Draft = typeof action === 'string'
            ? { ...draft, state: action }
            : { ...draft, choices: undefined, ...action, revision: draft.revision + 1 }
        const changed = await this.redis.eval(replaceIfCurrent, {
            keys: [prefix(owner) + draft.id],
            arguments: [JSON.stringify(draft), JSON.stringify(next)]
        })
        return changed === 1 ? next : null
    }
}
