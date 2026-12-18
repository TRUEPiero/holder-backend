import { drafts } from '../../containers/dialogs'
export type { Owner, Selection, Draft } from './draft-store'

export const createDraft = drafts.createDraft.bind(drafts)
export const readDraft = drafts.readDraft.bind(drafts)
export const transition = drafts.transition.bind(drafts)
