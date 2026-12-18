import { Prisma, type PrismaClient } from '@prisma/client'

function writeConflict(error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2034'
    // adapter-pg may surface a serialization failure directly at COMMIT.
    if (!(error instanceof Error) || error.name !== 'DriverAdapterError') return false
    const cause = error.cause
    return typeof cause === 'object' && cause !== null && 'originalCode' in cause && cause.originalCode === '40001'
}

export class Transactions {
    constructor(private readonly db: PrismaClient) {}

    run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }) {
        return this.db.$transaction(work, options)
    }

    async serializable<T>(conflict: () => Error, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        for (let attempt = 1; ; attempt++) {
            try {
                return await this.run(work, { isolationLevel: 'Serializable' })
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict()
                if (!writeConflict(error)) throw error
                if (attempt === 3) throw conflict()
            }
        }
    }
}
