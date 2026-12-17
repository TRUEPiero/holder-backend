import { assertTestTargets } from './guard'

assertTestTargets(process.env)
const target = process.argv[2]
if (!['restored', 'drift', 'legacy'].includes(target)) throw new Error('Invalid test database')
const url = new URL(process.env.DATABASE_URL!)
url.pathname = '/' + target
const result = Bun.spawnSync(['bun', 'scripts/deploy.ts'], {
    env: { ...process.env, DATABASE_URL: url.href }
})
const output = result.stdout.toString() + result.stderr.toString()
console.log(output)
if (target === 'drift') {
    if (!result.exitCode || !output.includes('diff exit 2') || !output.includes('unexpected'))
        throw new Error('Expected the schema drift guard to stop deployment')
} else if (result.exitCode) throw new Error('Restored database failed to deploy')
