import { Prisma } from '@prisma/client'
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

export const errorHandler = async ({ error, code, set, path }: {
    error: unknown, code: unknown, path?: string, set: { status?: unknown, headers?: Record<string, unknown> }
}) => {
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

    if (path?.includes('/assistant/') && (error instanceof Prisma.PrismaClientInitializationError ||
        (error instanceof Prisma.PrismaClientKnownRequestError && ['P1001', 'P1002', 'P2024'].includes(error.code)))) {
      set.status = 503
      return { code: 'ASSISTANT_UNAVAILABLE', description: 'Assistant unavailable' }
    }

    if (error instanceof AppError) {
      if (error.code === 'ASSISTANT_RATE_LIMIT' && set.headers) set.headers['retry-after'] = '900'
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