import type { PrismaClient } from '@prisma/client'

export class HealthRepository {
    constructor(private readonly db: PrismaClient) {}

    ping() {
        return this.db.$queryRaw`SELECT 1`
    }
}
