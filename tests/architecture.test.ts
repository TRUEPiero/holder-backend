import { expect, test } from 'bun:test'

function violations(file: string, source: string) {
    if (file.startsWith('modules/containers/') || file.includes('/migrations/')) return []
    const issues: string[] = []
    const repository = /\/repositories\/|\/repository\.ts$/.test(file)
    const service = /\/services\/|\/services?\.ts$|-service\.ts$/.test(file)
    if (/^\s*import\s+(?!type\b).*['"][^'"]*common\/(?:prisma|redis)['"]/m.test(source) && file !== 'src/index.ts')
        issues.push('global client')
    if (!repository && /\b(?:tx|db|prisma)\s*\.\s*(?:\$\w+|\w+\s*\.\s*\w+\s*\()/.test(source))
        issues.push('query outside repository')
    if (service && !file.startsWith('modules/bot/entities/') && /from ['"][^'"]*\/containers['"]/.test(source))
        issues.push('container inside service')
    if (/\bnew \w+(?:Repository|Service)\s*(?:<[^>]+>)?\s*\(/.test(source))
        issues.push('construction outside container')
    return issues.map(issue => file + ' — ' + issue)
}

test('business modules respect repository and constructor boundaries', async () => {
    const problems: string[] = []
    const scanned = new Set<string>()
    for await (const path of new Bun.Glob('{src,modules}/**/*.ts').scan('.')) {
        const file = path.replaceAll('\\', '/')
        scanned.add(file)
        problems.push(...violations(file, await Bun.file(path).text()))
    }
    expect(scanned.has('modules/project/src/modules/transaction/services/transfer.ts')).toBe(true)
    expect(scanned.has('src/index.ts')).toBe(true)
    expect(problems.sort()).toEqual([])
})

test('architecture guard identifies the offending service and permits transaction repositories', () => {
    const file = 'modules/project/services/payment.ts'
    expect(violations(file, "import db from '@common/prisma'")).toEqual([file + ' — global client'])
    expect(violations(file, 'tx.cashbox.update({})')).toEqual([file + ' — query outside repository'])
    expect(violations('modules/project/repositories/payment.ts', 'tx.cashbox.update({})')).toEqual([])
})
