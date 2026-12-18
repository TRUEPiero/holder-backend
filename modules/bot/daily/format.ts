import { i18n } from '../core/i18n'
import type { snapshot } from './snapshot'

// Plain text without parse_mode. Keep names on a single line and leave room for exact amounts.
function label(value: string) {
    return [...value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')].slice(0, 200).join('')
}

export function formatReport(report: Awaited<ReturnType<typeof snapshot>>) {
    const t = (id: string) => i18n.t(report.locale, 'daily-' + id)
    const header = [
        label(report.title) + ' · ' + report.date,
        t('income') + ': ' + report.income,
        t('expense') + ': ' + report.expense,
        t('balance') + ': ' + report.balance,
        '',
        report.top.length ? t('top') : t('empty'),
        ...report.top.map(g => label(g.title ?? t('other')) + ': ' + g.amount),
        '',
        t('budgets') + ' · ' + report.now.toISOString(),
    ]
    if (!report.budgets.length) header.push(t('none'))
    const parts: string[] = []
    let current = header.join('\n')
    for (const budget of report.budgets) {
        const line = label(budget.title) + ' · ' + t('remaining') + ' ' + budget.remaining +
            ' · ' + budget.dailyRecommendation + ' ' + t('per-day')
        if (current.length + line.length + 1 > 4050) {
            parts.push(current)
            current = line
        } else current += '\n' + line
    }
    parts.push(current)
    if (parts.length === 1) return parts
    return parts.map((part, i) => (i + 1) + '/' + parts.length + '\n' + part)
}
