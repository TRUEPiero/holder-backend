import type { TransactionRepository } from '../modules/project/src/modules/transaction/repositories/transaction'
import type { HistoryRepository } from '../modules/project/src/modules/transaction/repositories/history'

export function check(repo: TransactionRepository, result: Awaited<ReturnType<HistoryRepository['history']>>) {
    void repo.findByFilter({cashboxId: 1})
    // @ts-expect-error a string must not be accepted as an account ID
    void repo.findByFilter({cashboxId: 'other'})
    // @ts-expect-error an opaque cursor is never numeric
    result.nextCursor = 10
}
