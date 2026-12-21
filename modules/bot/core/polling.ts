type Start = (ready: () => void) => Promise<void>
type State = 'disabled' | 'starting' | 'running' | 'retrying' | 'stopped' | 'failed'

export class Polling {
    private active?: Promise<void>

    constructor(
        private readonly report: (state: State) => void,
        private readonly delay: (ms: number) => Promise<unknown>
    ) {}

    start(start?: Start) {
        if (this.active) return this.active
        if (!start) {
            this.report('disabled')
            return Promise.resolve()
        }
        this.active = this.run(start).finally(() => { this.active = undefined })
        return this.active
    }

    private async run(start: Start) {
        const waits = [1000, 5000, 30000]
        for (let attempt = 0; ; attempt++) {
            this.report('starting')
            try {
                await start(() => this.report('running'))
                this.report('stopped')
                return
            } catch {
                if (attempt === waits.length) {
                    this.report('failed')
                    return
                }
                this.report('retrying')
                await this.delay(waits[attempt])
            }
        }
    }
}
