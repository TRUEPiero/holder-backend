import db from '@common/prisma'
import { DailyQueue } from '../bot/daily/queue-service'
import { QueueRepository } from '../bot/daily/repositories/queue'
import { jobService } from './jobs'

export const dailyQueue = new DailyQueue(new QueueRepository(db), jobService)
