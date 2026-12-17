import { AppError } from "@common/errors";

class SameIdError extends AppError {
    constructor() {
        super('SAME_ID', 422, 'Same id');
    }
}

class AlreadyCanceledError extends AppError {
    constructor() {
        super('TRANSACTIONS_ALREADY_CANCELED', 400, 'transactions already canceled')
    }
}

export {
    SameIdError,
    AlreadyCanceledError
}
