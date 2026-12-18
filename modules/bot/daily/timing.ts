import { positiveInt } from '@common/limits'

const leaseMs = positiveInt('JOB_LEASE_SECONDS', 120) * 1000

export function lease(now: Date) {
    return new Date(+now + leaseMs)
}
