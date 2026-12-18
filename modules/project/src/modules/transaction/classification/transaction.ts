import { AppError } from '@common/errors'

export function conflict() {
    return new AppError('CLASSIFICATION_CONFLICT', 409, 'Classification has changed or is unavailable')
}

export function invalid() {
    return new AppError('INVALID_CLASSIFICATION', 422, 'Invalid classification')
}
