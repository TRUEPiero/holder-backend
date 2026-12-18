export { dialogStore } from '../../containers/dialogs'

export function dialogKey(chat?: number, from?: number) {
    return chat && from ? 'dialog:' + chat + ':' + from : undefined
}
