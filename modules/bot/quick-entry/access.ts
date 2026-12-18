import { container } from '../../containers'
export { pageSize } from './repository'

const access = container.entryAccess
export const actor = access.actor.bind(access)
export const authorize = access.authorize.bind(access)
export const projectChoices = access.projectChoices.bind(access)
export const accountChoices = access.accountChoices.bind(access)
export const openAccount = access.openAccount.bind(access)
