import { Prisma } from '@prisma/client'
import db from '@common/prisma'
import { AppError } from '@common/errors'

export function conflict() {
    return new AppError('CLASSIFICATION_CONFLICT', 409, 'Classification has changed or is unavailable')
}

export function invalid() {
    return new AppError('INVALID_CLASSIFICATION', 422, 'Invalid classification')
}

function writeConflict(error: unknown) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2034'
    // adapter-pg may surface a serialization failure directly at COMMIT.
    if (!(error instanceof Error) || error.name !== 'DriverAdapterError') return false
    const cause = error.cause
    return typeof cause === 'object' && cause !== null && 'originalCode' in cause && cause.originalCode === '40001'
}

export async function serializable<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await db.$transaction(work, { isolationLevel: 'Serializable' })
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict()
            if (!writeConflict(error)) throw error
            if (attempt === 3) throw conflict()
        }
    }
}
