import { Cause, Data } from 'effect'
import { isSqlError } from 'effect/sql/SqlError'

interface DatabaseFailure {
  readonly operation: string
  /** Why it failed: the SQL error reason (`UniqueViolation`, `ConnectionError`, …), or the tag or name of another failure */
  readonly reason: string
  /** The Postgres SQLSTATE (`23505`, `55P03`, …), when the driver gave one */
  readonly sqlState: string | undefined
  /** The query text with its placeholders (`$1`), never its parameters */
  readonly query: string | undefined
}

/**
 * Five digits or capitals with at least one digit: every SQLSTATE (23505, 55P03, P0001, XX000) has one, and a Node
 * errno code from a broken socket (EPIPE, EBUSY) has none
 */
const SQLSTATE = /^(?=[A-Z]*[0-9])[0-9A-Z]{5}$/

/** The failure and its causes, outermost first: `.cause` links and the squashed failure of an Effect `Cause` */
const failureChain = (failure: unknown): unknown[] => {
  const chain: unknown[] = []
  for (let link = failure; link !== null && link !== undefined && chain.length < 8; ) {
    chain.push(link)
    link = Cause.isCause(link)
      ? Cause.squash(link)
      : typeof link === 'object'
        ? (link as { cause?: unknown }).cause
        : undefined
  }
  return chain
}

const field = (link: unknown, key: string): unknown =>
  typeof link === 'object' && link !== null ? (link as Record<string, unknown>)[key] : undefined

const tagOf = (link: unknown): string => {
  const tag = field(link, '_tag')
  if (typeof tag === 'string') return tag
  return link instanceof Error ? link.name : typeof link
}

/**
 * A failed database operation, holding only what a log line or a Sentry event may show: the operation, the failure's
 * reason, its SQLSTATE and the query text without parameters. It never keeps the driver's error: drizzle's message
 * lists the query parameters (an address, a user id) and Postgres's `detail` repeats the offending values, and a
 * logged or reported `DatabaseError` printed its cause (#686, #687). `DatabaseError.fromFailure` is the only way to
 * make one.
 */
export class DatabaseError extends Data.TaggedError('DatabaseError')<DatabaseFailure> {
  private constructor(failure: DatabaseFailure) {
    super(failure)
  }

  /** The `DatabaseError` of `operation` that failed with `failure` (a SqlError, a drizzle query error, a `Cause`, …) */
  static fromFailure(operation: string, failure: unknown): DatabaseError {
    const chain = failureChain(failure)
    const sql = chain.find(isSqlError)
    const query = chain.map((link) => field(link, 'query')).find((text) => typeof text === 'string')
    const sqlState = [...chain, sql?.reason.cause]
      .map((link) => field(link, 'code'))
      .find((code): code is string => typeof code === 'string' && SQLSTATE.test(code))
    return new DatabaseError({
      operation,
      reason: sql ? sql.reason['_tag'] : tagOf(chain.at(-1)),
      sqlState,
      query: typeof query === 'string' ? query : undefined,
    })
  }

  override get message(): string {
    return `${this.operation} failed: ${this.reason}${this.sqlState ? ` (SQLSTATE ${this.sqlState})` : ''}`
  }
}