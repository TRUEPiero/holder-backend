import type { Transactions } from '../../src/repositories/transactions'
import type { AssistantPreferences } from './service'
import type { PreferenceRepository } from './repository'
import { personalDefaults, validZone, type ProfileKey } from './preferences'
import type { AnalysisRunner } from './runner'
import type { AnalysisService } from './analysis-service'
import type { RecommendationService, Reaction } from './recommendation-service'
import { simulation, type QuestionService, type Question, type Simulation } from './questions'
import { conflict, invalid, type CommandRepository } from './repositories/commands'
import type { RunRepository, Tx } from './repositories/runs'
import type { QueryRepository, PersonalPatch, Page } from './repositories/queries'
import type { FeedbackRepository } from './repositories/feedback'
import type { FactsRepository } from './repositories/facts'
import { assistantCalendar, day } from './periods'

export type ProjectPatch = {
    revision: number, enabled?: boolean, strategy?: string, allowedTopics?: string[],
    excludedCategoryIds?: number[], weeklyEnabled?: boolean, weeklyDay?: number,
    weeklyTime?: string, urgentTypes?: string[]
}

export class AssistantApi {
    constructor(
        private readonly transactions: Transactions,
        private readonly access: AssistantPreferences,
        private readonly prefs: PreferenceRepository,
        private readonly queries: QueryRepository,
        private readonly commands: CommandRepository,
        private readonly runner: AnalysisRunner,
        private readonly runs: RunRepository,
        private readonly analysis: AnalysisService,
        private readonly questions: QuestionService,
        private readonly feedback: FeedbackRepository,
        private readonly recommendations: RecommendationService,
        private readonly facts: FactsRepository,
        private readonly clock: () => Date
    ) {}

    private read<T>(work: (tx: Tx, now: Date) => Promise<T>) {
        return this.transactions.run(tx => work(tx, this.clock()), { isolationLevel: 'RepeatableRead' })
    }

    private async personal(tx: Tx, userId: number) {
        const { revision, zone, locale, quietEnabled, quietStart, quietEnd, dailyLimit, hideAmounts } =
            await this.prefs.personal(tx, userId) ?? personalDefaults
        return { revision, zone, locale, quietEnabled, quietStart, quietEnd, dailyLimit, hideAmounts }
    }

    user(userId: number, patch?: PersonalPatch, token = '') {
        if (!patch) return this.read(tx => this.personal(tx, userId))
        return this.transactions.serializable(conflict, tx => {
            const now = this.clock()
            return this.commands.execute(tx, { userId, projectId: 0 }, 'user', token, patch, now, async () => {
                if (patch.zone !== undefined && !validZone(patch.zone)) throw invalid()
                const merged = { ...await this.personal(tx, userId), ...patch }
                if (merged.quietEnabled && merged.quietStart === merged.quietEnd) throw invalid()
                await this.queries.personal(tx, userId, patch, now)
                return this.personal(tx, userId)
            })
        })
    }

    erase(userId: number, body: { projectId?: number, scope?: string, revision: number }, token: string) {
        if ((body.scope === 'all') === !!body.projectId) throw invalid()
        return this.transactions.serializable(conflict, tx =>
            this.commands.execute(tx, { userId, projectId: body.projectId ?? 0 }, 'delete', token, body, this.clock(), async () => {
                if ((await this.personal(tx, userId)).revision !== body.revision) throw conflict()
                const result = await this.runs.erase(tx, userId, body.projectId)
                return { erasureId: result.id }
            }))
    }

    private async settings(tx: Tx, key: ProfileKey) {
        const { project } = await this.access.read(tx, { getId: () => key.userId }, key.projectId)
        const { enabled, strategy, revision, allowedTopics, excludedCategoryIds, weeklyEnabled, weeklyDay,
            weeklyTime, urgentTypes } = project
        const { telegramId } = await this.queries.recipient(tx, key.userId)
        return {
            enabled, strategy, revision, allowedTopics, excludedCategoryIds, weeklyEnabled, weeklyDay, weeklyTime, urgentTypes,
            effectiveSettings: await this.personal(tx, key.userId), capabilities: { telegram: !!telegramId }
        }
    }

    readSettings(key: ProfileKey) {
        return this.read(tx => this.settings(tx, key))
    }

    preferences(key: ProfileKey, patch?: ProjectPatch, token = '') {
        if (!patch) return this.readSettings(key)
        return this.transactions.serializable(conflict, async tx => {
            const current = await this.settings(tx, key)
            const now = this.clock()
            return this.commands.execute(tx, key, 'preferences', token, patch, now, async () => {
                const { revision, enabled: requested, weeklyEnabled: weekly, urgentTypes: urgent,
                    allowedTopics, excludedCategoryIds, weeklyDay, weeklyTime, strategy } = patch
                const fields = { enabled: requested, weeklyEnabled: weekly, urgentTypes: urgent,
                    allowedTopics, excludedCategoryIds, weeklyDay, weeklyTime, strategy }
                if (revision !== current.revision) throw conflict()
                if (fields.excludedCategoryIds) await this.queries.validateCategories(tx, key.projectId, fields.excludedCategoryIds)
                const enabled = fields.enabled ?? current.enabled
                if (!enabled && (fields.weeklyEnabled || fields.urgentTypes?.length)) throw invalid()
                const weeklyEnabled = enabled && (fields.weeklyEnabled ?? current.weeklyEnabled)
                const urgentTypes = enabled ? fields.urgentTypes ?? current.urgentTypes : []
                const { telegramId } = await this.queries.recipient(tx, key.userId)
                const channel = weeklyEnabled || urgentTypes.length > 0
                if (channel && !telegramId) throw conflict()
                if (!await this.prefs.save(tx, key, revision, {
                    ...fields, enabled, weeklyEnabled, urgentTypes, recipient: channel ? telegramId : null,
                    nextRunAt: enabled ? now : null, lastFullAt: null
                })) throw conflict()
                return this.settings(tx, key)
            })
        })
    }

    overview(key: ProfileKey) {
        return this.read(async (tx, now) => {
            const { project, personal } = await this.access.read(tx, { getId: () => key.userId }, key.projectId)
            if (!project.enabled || project.id === null) return { status: 'disabled' }
            const run = await this.runs.latest(tx, project.id, now)
            if (!run) return { status: 'pending' }
            const changed = project.revision !== run.revision || personal.revision !== run.personalRevision
            return {
                runId: run.id, status: changed ? 'stale' : run.status, asOf: run.asOf,
                dataThrough: run.snapshot?.dataThrough, nextRefresh: project.nextRunAt,
                snapshot: changed ? null : run.snapshot?.payload
            }
        })
    }

    refresh(key: ProfileKey, token: string) {
        return this.transactions.serializable(conflict, async tx => {
            await this.access.requireEnabled(tx, key)
            const now = this.clock()
            return this.commands.execute(tx, key, 'refresh', token, {}, now, async () => {
                const run = await this.runner.request(tx, key, now)
                return { runId: run.id, status: run.status }
            })
        })
    }

    page(key: ProfileKey, type: 'insights' | 'recommendations', query: Page) {
        return this.read(async (tx, now) => {
            const { project, personal } = await this.access.requireEnabled(tx, key)
            const latest = await this.runs.latest(tx, project.id, now)
            if (!latest || latest.revision !== project.revision || latest.personalRevision !== personal.revision) {
                if (query.cursor) throw conflict()
                return { data: [], nextCursor: null }
            }
            return this.queries.page(tx, project.id, latest.id, type, query, now)
        })
    }

    detail(key: ProfileKey, kind: string, id: string) {
        return this.read(async (tx, now) => {
            const { project } = await this.access.requireEnabled(tx, key)
            if (kind === 'analyses') return this.queries.run(tx, project.id, id, now)
            if (kind === 'insights') return this.queries.insight(tx, project.id, id, now)
            const { profileId, fingerprint, ...card } = await this.feedback.card(tx, project.id, id, now)
            if (kind === 'outcome') return card.outcome
            return { ...card, actions: card.status === 'accepted' ? ['hide'] : ['view', 'accept', 'snooze', 'hide'] }
        })
    }

    react(key: ProfileKey, id: string, input: Reaction, token: string) {
        return this.transactions.serializable(conflict, async tx => {
            const { project, personal } = await this.access.requireEnabled(tx, key)
            const now = this.clock()
            await this.feedback.card(tx, project.id, id, now)
            return this.commands.execute(tx, key, 'feedback/' + id, token, input, now,
                () => this.recommendations.react(tx, project.id, key.projectId, personal.zone, id, input, now))
        })
    }

    ask(key: ProfileKey, input: Question) {
        return this.read(async (tx, now) => {
            const snapshot = await this.analysis.calculate(tx, key, now)
            return this.questions.answer(tx, snapshot, input)
        })
    }

    async simulate(key: ProfileKey, input: Simulation) {
        return simulation(await this.analysis.snapshot(key, this.clock()), input)
    }

    weekly(key: ProfileKey, weekStart?: string) {
        return this.read(async (tx, now) => {
            const { personal } = await this.access.requireEnabled(tx, key)
            const dates = assistantCalendar(now, personal.zone)
            const start = weekStart ? Date.parse(weekStart) : dates.today - ((new Date(dates.today).getUTCDay() + 6) % 7 + 7) * day
            if (new Date(start).getUTCDay() !== 1 || start + 7 * day > dates.today) throw invalid()
            const period = dates.interval(start, start + 7 * day)
            const [facts] = await this.facts.windows(tx, key.projectId, [period])
            return { period, income: facts.income.toFixed(), expense: facts.expense.toFixed(), complete: facts.complete }
        })
    }
}
