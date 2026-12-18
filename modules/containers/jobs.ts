import db from '@common/prisma'
import { Transactions } from '../../src/repositories/transactions'
import { JobService } from '../events/src/job-service'
import { JobRepository } from '../events/src/repositories/jobs'

export const transactions = new Transactions(db)
export const jobService = new JobService(new JobRepository(db), transactions)
