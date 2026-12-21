import { expect, test } from 'bun:test'
import { Polling } from '../modules/bot/core/polling'

test('B03 disabled, bounded failure, no duplicate loop, recovery and stop', async () => {
    const states: string[] = []
    const waits: number[] = []
    const polling = new Polling(state => states.push(state), async ms => waits.push(ms))
    await polling.start()
    expect(states.splice(0)).toEqual(['disabled'])
    const failed = polling.start(async () => { throw new Error('offline') })
    expect(polling.start()).toBe(failed)
    await failed
    expect(waits).toEqual([1000, 5000, 30000])
    expect(states).not.toContain('running')
    expect(states.at(-1)).toBe('failed')
    states.length = 0
    let count = 0
    await polling.start(async ready => {
        ready()
        if (++count === 1) throw new Error('interrupted')
    })
    expect(states).toEqual(['starting', 'running', 'retrying', 'starting', 'running', 'stopped'])
})
