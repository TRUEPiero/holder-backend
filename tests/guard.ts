export function assertTestTargets(env: NodeJS.ProcessEnv) {
    if (env.NODE_ENV !== 'test' ||
        env.DATABASE_URL !== 'postgresql://test:test@pg-test:5432/holder_test' ||
        env.REDIS_URL !== 'redis://redis-test:6379') {
        throw new Error('Refusing non-test services')
    }
}

if (import.meta.main) assertTestTargets(process.env)
