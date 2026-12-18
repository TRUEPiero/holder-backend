import { NotFoundError } from '@common/errors'
import { container } from '../../containers'
import { actor, authorize, openAccount } from './access'
import { transition, type Draft, type Owner } from './store'

export async function confirm(owner: Owner, draft: Draft) {
    const { projectId, cashboxId } = draft
    const user = draft.favorite ? await actor(owner) : (await authorize(owner, projectId)).user
    if (!draft.favorite && !await openAccount(projectId, cashboxId)) throw new NotFoundError('CASHBOX')

    // Once claimed, only an identical replay may reach the ledger. Click IDs differ between retries.
    const claimed = draft.state === 'processing' ? draft : await transition(owner, draft, 'processing')
    if (!claimed || claimed.expiresAt * 1000 <= Date.now()) return 'quick-stale'
    const key = `tg-draft-${owner.senderId}-${claimed.update}`
    if (claimed.favorite) {
        const { id, version } = claimed.favorite
        await container.transferService.applyFavorite(projectId, id, user, { version, amount: claimed.entry.amount }, key)
    } else {
        await container.transferService.transferWithExternal(projectId, cashboxId, claimed.entry, user, key)
    }
    await transition(owner, claimed, 'done')
    return 'quick-done'
}
