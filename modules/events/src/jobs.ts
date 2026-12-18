import { jobService } from '../../containers/jobs'

export const runPeriod = jobService.runPeriod.bind(jobService)
export const retryDue = jobService.retryDue.bind(jobService)
