import type { Page, ProfileCommand, Rebase } from './repositories/profiles'
import type { Transactions } from '../../src/repositories/transactions'
import type { UserEntity } from '../user/src/modules/user/entities/User'
import type { ProjectService } from '../project/src/modules/project/services'
import type { SummaryAccess } from '../project/src/modules/project/summary/access'
import type { RuleRepository } from './repositories/rules'
import type { FactsRepository } from './repositories/facts'
import type { Tx } from './repositories/runs'
import { conflict, invalid, type CommandRepository } from './repositories/commands'
import { catalog, compile, financialRules, metrics, operators, templates, type Rules } from './rules'
import { categoryChanges } from './observations'
import { assistantCalendar, day } from './periods'
import { validZone } from './preferences'
import { Amount } from './facts'
import { habits, stability, type DayExpense } from './observations'
import { paymentSignals } from './signals'
import type { SignalRepository } from './repositories/signals'
import type { Facts } from './facts'

type Window = { revision: number, from: string, to: string, zone: string }
type Publication = { revision: number, previewId: string, expectedActiveVersion: number,
    profileRevision?: number, expectedActiveRevision?: number, reason: string, acknowledgeNoData?: boolean }
export type Command =
    | ProfileCommand | Rebase
    | { action: 'create', restoredFrom?: number, profileId?: string, name?: string }
    | { action: 'edit', id: string, revision: number, payload: object, name?: string }
    | { action: 'remove', id: string, revision: number }
    | ({ action: 'preview', id: string } & Window)
    | ({ action: 'publish', id: string } & Publication)

function simulateRules(windows: Facts[], period: string, rules: Rules, days: DayExpense[]) {
    const results = new Set<string>()
    const [current, ...history] = windows.slice(0, period === 'week' ? 5 : 4)
    const trend = period === 'month' ? stability(windows) : null
    const label = current.period.from.toISOString()
    if (period === 'week' && rules.enabled.has('A07') && windows.every(w => w.complete) &&
        habits(days, rules.comparison.specialDays)) results.add('A07/' + label)
    if (trend && rules.enabled.has('A09') && trend.deficits >= rules.params.A09.deficitMonths) results.add('A09/' + label)
    if (trend && rules.enabled.has('A10') && trend.current.rate && trend.previous.rate &&
        new Amount(trend.current.rate).minus(trend.previous.rate).abs().gte(rules.params.A10.differencePoints))
        results.add('A10/' + label)
    for (const item of categoryChanges(current, history, rules.comparison)) {
        if (period === 'month' && rules.enabled.has('A05') && item.count >= rules.params.A05.minPurchases &&
            'usualCount' in item && item.usualCount && new Amount(item.count).gt(item.usualCount))
            results.add('A05/' + label + '/' + item.categoryId)
        const code = item.codes.find(c => rules.enabled.has(c))
        if (code) results.add(code + '/' + current.period.from.toISOString() + '/' + item.categoryId)
    }
    for (const item of financialRules(rules, period, [current, ...history], trend?.deficits)) {
        const existing = item.topic + '/' + item.subject
        if (!results.has(existing)) results.add(item.key + '/' + item.subject)
    }
    return [...results]
}

export class RuleService {
    constructor(private readonly transactions: Transactions, private readonly projects: ProjectService,
        private readonly access: SummaryAccess, private readonly repo: RuleRepository,
        private readonly facts: FactsRepository, private readonly commands: CommandRepository,
        private readonly signals: SignalRepository) {}

    async list(actor: UserEntity, projectId: number, kind: string, query: Page) {
        await this.projects.authorize(projectId,actor,'settings:update')
        return this.transactions.run(async tx => {
            await this.access.manageRules(tx,actor,projectId)
            const page = await this.repo.list(tx, projectId, kind, query)
            if (kind !== 'profiles') return page
            // The editor needs the parameter ranges even when financial previews are forbidden.
            return { ...page, ruleCatalog: { catalog, metrics, operators, templates, engineVersion: 1 } }
        }, { isolationLevel: 'RepeatableRead' })
    }

    async read(actor: UserEntity, projectId: number, action: string, id?: string) {
        const publicView = action === 'active' || action === 'catalog'
        if (!publicView) await this.projects.authorize(projectId, actor, 'settings:update')
        return this.transactions.run(async tx => {
            if (publicView) await this.access.authorize(tx, actor, { projectId })
            else await this.access.manageRules(tx, actor, projectId)
            if (action === 'catalog') return { catalog, metrics, operators, templates, engineVersion: 1 }
            if (action === 'active') return this.repo.active(tx, projectId)
            if (action === 'profile') return this.repo.detail(tx,projectId,id ?? '')
            if (action === 'merge') return this.repo.comparison(tx,await this.repo.draft(tx,projectId,id ?? '',new Date()))
            if (action === 'versions') return this.repo.versions(tx, projectId, id)
            if (action === 'version') return this.repo.version(tx, projectId, Number(id))
            return this.repo.draft(tx, projectId, id ?? '', new Date())
        }, { isolationLevel: 'RepeatableRead' })
    }

    async write(actor: UserEntity, projectId: number, input: Command, token: string) {
        await this.projects.authorize(projectId, actor, 'settings:update')
        const userId = actor.getId()
        return this.transactions.serializable(conflict, async tx => {
            const now = new Date()
            await this.access.manageRules(tx, actor, projectId)
            if (input.action === 'preview') await this.access.authorize(tx, actor, { projectId })
            return this.commands.execute(tx, { userId, projectId }, 'rules/' + input.action, token, input, now, async () => {
                const set = await this.repo.initialize(tx,projectId)
                if (input.action === 'create') return this.repo.create(tx,set,userId,input)
                if (!('id' in input)) return this.repo.manage(tx,set,userId,input)
                const draft = await this.repo.draft(tx, projectId, input.id, now)
                if (draft.revision !== input.revision) throw conflict()
                if (input.action === 'remove') return this.repo.edit(tx, draft, userId)
                const profile = await this.repo.profile(tx,projectId,draft.profileId)
                if (profile.archived) throw conflict()
                if (input.action === 'rebase') return this.repo.rebase(tx,draft,userId,input)
                const rules = compile(input.action === 'edit' ? input.payload : draft.payload)
                await this.repo.validate(tx, projectId, rules)
                if (input.action === 'edit') return this.repo.edit(tx, draft, userId, input.payload, input.name)
                if (profile.revision !== draft.profileRevision || draft.activeRevision !== set.revision ||
                    draft.legacy && profile.id !== set.activeProfileId) throw conflict()
                if (input.action === 'publish') return this.repo.publish(tx, set, draft, userId, input, now)
                const active = await this.repo.version(tx, projectId, profile.version)
                if (draft.baseVersion !== active.version) throw conflict()
                const preview = await this.preview(tx, projectId, input, now, compile(active.payload), rules)
                const record = await this.repo.preview(tx, draft, input.zone, preview.from, preview.to, preview.noData, now)
                return { ...preview, previewId: record.id, expiresAt: record.expiresAt }
            })
        })
    }

    private async preview(tx: Tx, projectId: number, input: Window, now: Date, before: Rules, after: Rules) {
        if (!validZone(input.zone)) throw invalid()
        const dates = assistantCalendar(now, input.zone)
        const start = Date.parse(input.from)
        const end = Date.parse(input.to) + day
        if (!Number.isFinite(end - start) || end > dates.today || end <= start || end - start > 90 * day) throw invalid()
        const period = dates.interval(start, end)
        const [total] = await this.facts.windows(tx, projectId, [period])
        const payments = await this.signals.recent(tx, projectId, new Date(+period.to - 1), period.from,
            Math.max(before.alerts.windowSeconds, after.alerts.windowSeconds))
        const signals = (rules: Rules) => paymentSignals(payments, period.from, rules.alerts)
            .filter(r => rules.enabled.has(r.code)).map(r => r.code + '/' + r.transactionId)
        const old = signals(before)
        const proposed = signals(after)
        const cache = new Map<string, Facts>()
        let skipped = 0
        for (let label = start + day; label <= end; label += day) {
            const date = new Date(label)
            const pivot = assistantCalendar(dates.interval(label, label + day).from, input.zone)
            const sets = []
            if (date.getUTCDay() === 1) sets.push({ unit: 'week', windows: [1,2,3,4,5,6,7,8].map(pivot.week) })
            if (date.getUTCDate() === 1) sets.push({ unit: 'month', windows: [1,2,3,4,5,6].map(i => pivot.months(1, i)) })
            for (const item of sets) {
                if (item.windows[0].from < period.from) continue
                const facts: Facts[] = []
                for (const window of item.windows) {
                    const key = item.unit + '/' + window.from.toISOString()
                    const fact = cache.get(key) ?? (await this.facts.windows(tx, projectId, [window]))[0]
                    cache.set(key, fact)
                    facts.push(fact)
                }
                const days = item.unit === 'week' ? await this.facts.weekdays(tx, projectId, {
                    ...item.windows[0], from: item.windows[7].from, days: 56
                }) : []
                if (!facts.every(f => f.complete)) skipped++
                old.push(...simulateRules(facts, item.unit, before, days))
                proposed.push(...simulateRules(facts, item.unit, after, days))
            }
        }
        const added = proposed.filter(k => !old.includes(k))
        const removed = old.filter(k => !proposed.includes(k))
        const noData = !total.groups.size && total.income.isZero()
        return {
            from: period.from, to: period.to, noData, status: noData ? 'no_data' : 'ready',
            added: added.length, removed: removed.length, examples: added.slice(0, 20).map(key => key.split('/')[0]),
            counts: Object.fromEntries([...new Set(proposed.map(k => k.split('/')[0]))].map(code =>
                [code, proposed.filter(k => k.startsWith(code + '/')).length])),
            skipped, reasons: [...(skipped ? ['insufficient_history'] : []), 'history_unavailable']
        }
    }
}
