import { format } from 'node:util'
import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Cause, Effect } from 'effect'
import { SqlError, UniqueViolation } from 'effect/sql/SqlError'
import { describe, expect, it, vi } from 'vite-plus/test'
import { DatabaseError } from './errors'

const ADDRESS = 'leak@example.com'

/** What a failed insert fails with through drizzle-orm/effect-postgres: the query, its parameters, the pg error */
const failedInsert = () => {
  const driverError = Object.assign(new Error('duplicate key value violates unique constraint "user_email_unique"'), {
    code: '23505',
    detail: `Key (email)=(${ADDRESS}) already exists.`,
  })
  return new EffectDrizzleQueryError({
    query: 'insert into "user" ("id", "email") values ($1, $2)',
    params: ['user-1', ADDRESS],
    cause: Cause.fail(
      new SqlError({
        reason: new UniqueViolation({
          cause: driverError,
          message: driverError.message,
          constraint: 'user_email_unique',
        }),
      }),
    ),
  })
}

describe('DatabaseError', () => {
  it('never carries the query parameters to a log line, an error message or a Cause', () => {
    const error = DatabaseError.fromFailure('Insert user', failedInsert())
    expect(error).toMatchObject({
      operation: 'Insert user',
      reason: 'UniqueViolation',
      sqlState: '23505',
      query: 'insert into "user" ("id", "email") values ($1, $2)',
    })

    const logged: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(format(...args))),
    )
    Effect.runSync(Effect.logWarning('Could not insert the user', error))
    for (const spy of spies) spy.mockRestore()

    const shown = [String(error), error.stack ?? '', JSON.stringify(error), Cause.pretty(Cause.fail(error)), ...logged]
    expect(logged.length).toBeGreaterThan(0)
    expect(
      shown.filter((text) => text.includes(ADDRESS) || text.includes('user-1')),
      'a DatabaseError never carries the query parameters',
    ).toEqual([])
  })

  it('names the failure of a non-SQL error by its tag or name', () => {
    expect(DatabaseError.fromFailure('Read', new Error('boom'))).toMatchObject({ reason: 'Error', sqlState: undefined })
    expect(DatabaseError.fromFailure('Read', Cause.fail(new TypeError('x')))).toMatchObject({ reason: 'TypeError' })
  })

  it('reads no SQLSTATE from a Node errno code of the same length', () => {
    const socket = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
    const failure = new Error('Connection lost', { cause: socket })
    expect(DatabaseError.fromFailure('Read', failure)).toMatchObject({ sqlState: undefined })
  })

  it('can only be made from a failure', () => {
    // The failure is complete, so the only error left is the private constructor: DatabaseError.fromFailure, which
    // keeps the reason and never the raw cause, is the only way to make one
    const skipRedaction = () =>
      // @ts-expect-error the constructor is private
      new DatabaseError({ operation: 'Insert user', reason: 'UniqueViolation', sqlState: undefined, query: undefined })
    expect(skipRedaction).toBeTypeOf('function')
  })
})