import { Effect, Fiber } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { audited } from './audit'
import type { Principal } from './require-admin'

const principal: Principal = {
  type: 'human',
  id: 'owner@example.invalid',
  actor: 'human:owner@example.invalid',
  scopes: ['*'],
  access: { email: 'owner@example.invalid' },
}

const auditLines = (log: { mock: { calls: unknown[][] } }) =>
  log.mock.calls.map(([line]) => line).filter((line) => typeof line === 'string' && line.includes('"admin_audit"'))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('audited', () => {
  it('logs the line of a write that commits after its request was cancelled', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    let commit = () => {}
    const committed = new Promise<void>((resolve) => {
      commit = resolve
    })
    let writing = () => {}
    const started = new Promise<void>((resolve) => {
      writing = resolve
    })
    const write = Effect.promise(async () => {
      writing()
      await committed
      return { id: 7 }
    })
    const fiber = Effect.runFork(
      audited(principal, write, (row) => ({ action: 'test.write', target: row.id, outcome: 'ok' })),
    )
    await started
    // the request goes away while the write is still committing
    const cancelled = Effect.runPromise(Fiber.interrupt(fiber))
    commit()
    await cancelled
    expect(auditLines(log)).toHaveLength(1)
    expect(JSON.parse(auditLines(log)[0] as string)).toMatchObject({ action: 'test.write', target: 7 })
  })

  it('logs nothing when the write fails or answers no entry', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await Effect.runPromiseExit(audited(principal, Effect.fail('rolled back'), () => ({ action: 'x', outcome: 'ok' })))
    await Effect.runPromise(audited(principal, Effect.succeed('conflict'), () => undefined))
    expect(auditLines(log)).toHaveLength(0)
  })
})