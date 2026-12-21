import { AppError } from "@common/errors";

function validationDescription(error: unknown) {
    if (typeof error === 'object' && error && 'type' in error) {
        switch (error.type) {
            case 'body': return 'Invalid request body'
            case 'query': return 'Invalid query parameters'
            case 'params': return 'Invalid path parameters'
        }
    }
    return 'Invalid request data'
}

export const errorHandler = async ({ error, code, set }: { error: unknown, code: unknown, set: { status?: unknown } }) => {
    if (code === 'VALIDATION') {
      set.status = 422
      return {
        code: 'VALIDATION_ERROR',
        description: validationDescription(error)
      }
    };

    if(code === 'NOT_FOUND') {
      set.status = 404
      return {
        code: 'NOT_FOUND',
        description: "Method or path not found"
      }
    }

    if (error instanceof AppError) {
      set.status = error.status;
      return {
        code: error.code,
        description: error.description
      };
    }

    console.error('[http] INTERNAL_ERROR');

    set.status = 500;
    return {
      code: 'INTERNAL_ERROR',
      description: 'Unexpected error'
    };
};