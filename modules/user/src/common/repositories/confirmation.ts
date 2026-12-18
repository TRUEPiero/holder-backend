import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = Prisma.TransactionClient

export class ConfirmationRepository {
    constructor(private readonly db: PrismaClient) {}

    async lock(tx: Tx, id: string) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`
    }

    rate(tx: Tx, bucket: string) {
        return tx.confirmationLimit.findUnique({ where: { bucket } })
    }

    saveRate(tx: Tx, bucket: string, sent: Date[]) {
        return tx.confirmationLimit.upsert({ where: { bucket }, create: { bucket, sent }, update: { sent } })
    }

    save(tx: Tx, id: string, values: { hash: string, expires: Date, attempts: number, version?: number }) {
        return tx.confirmation.upsert({ where: { id }, create: { id, ...values }, update: values })
    }

    discard(id: string, hash: string, tx: Tx = this.db) {
        return tx.confirmation.deleteMany({ where: { id, hash } })
    }

    get(tx: Tx, id: string) {
        return tx.confirmation.findUnique({ where: { id } })
    }

    failedAttempt(tx: Tx, id: string) {
        return tx.confirmation.update({ where: { id }, data: { attempts: { increment: 1 } } })
    }

    remove(tx: Tx, id: string) {
        return tx.confirmation.delete({ where: { id } })
    }
}
