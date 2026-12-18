import { getRedis } from '@common/redis'
import { positiveInt } from '@common/limits'
import { DialogStore } from '../bot/core/dialog-store'
import { DraftStore } from '../bot/quick-entry/draft-store'

export const drafts = new DraftStore(getRedis())

export function dialogStore(ttl = positiveInt('DIALOG_TTL_SECONDS', 86400, 2592000)) {
    return new DialogStore(getRedis(), ttl)
}
