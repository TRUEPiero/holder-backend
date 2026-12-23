import { Client } from 'pg'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL required')
const client = new Client({ connectionString: url })
const baseline = '0001_baseline'

async function prisma(...args: string[]) {
    const proc = Bun.spawn(['bunx', 'prisma', 'migrate', ...args], {
        stdout: 'inherit', stderr: 'inherit'
    })
    const code = await proc.exited
    if (code !== 0) throw new Error('Migration check failed: ' + args[0] + ' exit ' + code)
}

await client.connect()
try {
    // Serialize the initial adoption of databases created by db push.
    await client.query('SELECT pg_advisory_lock(73010302)')
    const { rows: [state] } = await client.query(`
        SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS tracked,
               EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace
                       AND relkind IN ('r','p','v','m','S'))
               OR EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace
                          AND typtype IN ('e','d')) AS populated
    `)
    if (state.populated) {
        const names = [baseline, '0002_identity', '0003_ledger', '0004_tags', '0005_jobs',
            '0006_transaction_categories', '0007_daily_summary', '0008_favorites', '0009_category_budgets',
            '0010_budget_notifications', '0011_recurring_budgets', '0012_job_retention', '0013_assistant_preferences',
            '0014_assistant_analysis', '0015_assistant_delivery', '0016_assistant_rules', '0017_operation_alerts', '0018_assistant_profiles']
        const history = state.tracked
            ? (await client.query('SELECT * FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name')).rows
            : []
        if (state.tracked && !history.length) throw new Error('Empty migration history')
        for (const [index, entry] of history.entries()) {
            const name = names[index]
            if (!name || entry.migration_name !== name || !entry.finished_at) throw new Error('Unexpected migration history')
            const sql = await Bun.file('prisma/migrations/' + name + '/migration.sql').text()
            const checksum = new Bun.CryptoHasher('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex')
            if (entry.checksum !== checksum) throw new Error('Migration checksum mismatch')
        }
        const schema = history.length === names.length ? 'prisma/schema.prisma' : `scripts/${names[Math.max(0, history.length - 1)]}.prisma`
        await prisma('diff', '--from-config-datasource', '--to-schema', schema, '--exit-code')
        if (!state.tracked) await prisma('resolve', '--applied', baseline)
    }
    await prisma('deploy')
    const { default: db } = await import('../src/common/prisma')
    const { importProfiles } = await import('../modules/assistant/repositories/profile-import')
    try {
        await importProfiles(db)
    } finally {
        await db.$disconnect()
    }
} finally {
    await client.end()
}
