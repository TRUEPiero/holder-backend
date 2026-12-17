const project = 'holder-test-' + crypto.randomUUID()
const compose = (...args: string[]) => Bun.spawnSync(
    ['docker', 'compose', '-p', project, '-f', 'compose.test.yaml', ...args],
    { stdout: 'inherit', stderr: 'inherit' }
).exitCode

try {
    const pg = (...args: string[]) => compose('exec', '-T', 'pg-test', 'sh', '/checks/copy.sh', ...args)
    const verify = (db: string) => compose('run', '--rm', 'suite', 'bun', 'tests/verify.ts', db)
    process.exitCode = compose('run', '--rm', 'install') ||
        compose('run', '--rm', 'suite') ||
        pg('restore') || verify('restored') || verify('restored') ||
        pg('compare') || verify('legacy') || verify('drift') || pg('unchanged')
} finally {
    if (compose('down', '--volumes')) process.exitCode = 1
}
