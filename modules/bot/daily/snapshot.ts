import { container } from '../../containers'

const service = container.snapshotService
export const snapshot = service.snapshot.bind(service)
export const recipientFor = service.recipientFor.bind(service)
