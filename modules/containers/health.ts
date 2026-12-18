import { getRedis } from '@common/redis'
import db from '@common/prisma'
import { HealthRepository } from '../../src/repositories/health'

const repository = new HealthRepository(db)
export const probes = [() => repository.ping(), () => getRedis().ping()]
