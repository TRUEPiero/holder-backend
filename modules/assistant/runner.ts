import { AppError } from '@common/errors'
import type { DeliveryService } from './delivery-service'
import type { RecommendationService } from './recommendation-service'
import type { Transactions } from '../../src/repositories/transactions'
import type { JobService } from '../events/src/job-service'
import { calendar } from '../bot/daily/calendar'
import type { AssistantPreferences } from './service'
import type { AnalysisService } from './analysis-service'
import type { RunRepository, Tx } from './repositories/runs'
import type { ProfileKey } from './preferences'

const conflict = () => new AppError('ASSISTANT_CONFLICT', 409, 'Retry refresh')
function revoked(error: unknown) {
    return error instanceof AppError && (error.status === 403 || error.status === 404)
}

export class AnalysisRunner {
    constructor(
        private readonly transactions: Transactions,
        private readonly jobs: JobService,
        private readonly access: AssistantPreferences,
        private readonly analysis: AnalysisService,
        private readonly repo: RunRepository,
        private readonly recommendations: RecommendationService,
        private readonly delivery: DeliveryService,
        private readonly clock: () => Date
    ) {}

    async request(tx: Tx, key: ProfileKey, now: Date) {
        const { personal, project } = await this.access.requireEnabled(tx, key)
        return this.repo.enqueue(tx, project, personal.revision, now, 'manual')
    }

    async schedule(tx: Tx, now: Date) {
        await this.repo.cleanup(tx, now)
        for (const profile of await this.repo.due(tx, now)) {
            const { userId, projectId } = profile
            try {
                const { personal } = await this.access.requireEnabled(tx, { userId, projectId })
                const morning = calendar(personal.zone).today(now, '04:00')
                const full = !profile.lastFullAt || (morning <= now && profile.lastFullAt < morning)
                await this.repo.enqueue(tx, profile, personal.revision, now, full ? 'daily' : 'risk')
            } catch (error) {
                if (!revoked(error)) throw error
                await this.repo.erase(tx, userId, projectId)
            }
        }
    }

    async process(profileId?: number) {
        const run = await this.transactions.run(tx => this.repo.claim(tx, this.clock(), profileId))
        if (!run) return false
        const { userId, projectId } = run.profile
        const key = { userId, projectId }
        try {
            const snapshot = await this.analysis.snapshot(key, run.asOf)
            await this.transactions.serializable(conflict, async tx => {
                const { personal, project } = await this.access.requireEnabled(tx, key)
                if (personal.revision !== run.personalRevision || project.revision !== run.revision ||
                    snapshot.personal.revision !== run.personalRevision || snapshot.project.revision !== run.revision)
                    return this.repo.fail(tx, run)
                const now = this.clock()
                if (!await this.repo.publish(tx, run, key, snapshot, now)) return this.repo.fail(tx, run)
                await this.recommendations.evaluate(tx, run.profileId, projectId, personal.zone, now)
                await this.delivery.queue(tx, snapshot)
            })
        } catch (error) {
            await this.transactions.run(async tx => {
                await this.repo.fail(tx, run)
                if (revoked(error)) {
                    try {
                        await this.access.read(tx, { getId: () => userId }, projectId)
                    } catch (current) {
                        if (!revoked(current)) throw current
                        await this.repo.erase(tx, userId, projectId)
                    }
                }
            })
            console.error('[assistant]', run.id, revoked(error) ? 'ACCESS_REVOKED' : 'ANALYSIS_FAILED')
        }
        return true
    }

    async tick() {
        const now = this.clock()
        const period = new Date(Math.floor(+now / 60000) * 60000)
        await this.jobs.runPeriod('assistant.analysis', period, { execute: tx => this.schedule(tx, now) })
        for (let i = 0; i < 50; i++) if (!await this.process()) break
    }

    start() {
        const poll = async () => {
            try { await this.tick() }
            catch { console.error('[assistant] SCHEDULER_FAILED') }
            finally { setTimeout(poll, 60000).unref() }
        }
        void poll()
    }
}
