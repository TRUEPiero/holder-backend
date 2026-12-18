import { container } from '../../containers'

export const processBalance = container.balance.processBalance.bind(container.balance)
export const startBalanceWorker = container.balance.startBalanceWorker.bind(container.balance)
