import { dailyQueue } from '../../containers/daily-queue'

export const plan = dailyQueue.plan.bind(dailyQueue)
export const schedule = dailyQueue.schedule.bind(dailyQueue)
export const startPlanner = dailyQueue.startPlanner.bind(dailyQueue)
export const available = dailyQueue.available.bind(dailyQueue)
export const claimDelivery = dailyQueue.claimDelivery.bind(dailyQueue)
export const recover = dailyQueue.recover.bind(dailyQueue)
