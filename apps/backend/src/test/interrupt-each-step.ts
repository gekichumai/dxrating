import { Effect, Scope } from 'effect'
import { Database } from '../db/index'
import { runApp, type ApplicationServices } from '../runtime'

type DatabaseService = typeof Database.Service

/**
 * Interrupts a program after each of its database steps in turn, as a shutdown or a client abort would, and checks
 * after every interruption that what the program took (a claim, a running job) was given back.
 *
 * Step N is the Nth query, raw statement or transaction to finish. The interruption comes as if from outside the fiber:
 * code that runs after `yield* Effect.exit(...)` or `yield*` of the step is skipped, and inside an uninterruptible
 * region (an `acquire`) it waits for the region to end. Only finalizers run, which is the point: cleanup that a
 * continuation does instead of a finalizer is left undone, and `released` fails.
 *
 * Runs until the program finishes without reaching step N; answers how many steps it took. The program reads the
 * database from its argument or from the `Database` service: both count.
 */
export const interruptAfterEachStep = async <A, E>(options: {
  program: (database: DatabaseService) => Effect.Effect<A, E, ApplicationServices | Scope.Scope>
  /** Undoes the previous run (a fresh row, a fresh idempotency key) */
  reset?: () => Promise<void>
  /** Fails when the run interrupted after `step` left something held */
  released: (step: number) => Promise<void>
}): Promise<number> => {
  for (let step = 1; ; step++) {
    await options.reset?.()
    let reached = false
    const run = Effect.gen(function* () {
      const database = yield* Database
      let finished = 0
      const afterStep = Effect.withFiber((fiber) =>
        Effect.sync(() => {
          finished += 1
          if (finished !== step) return
          reached = true
          fiber.interruptUnsafe()
        }),
      )
      const counting: DatabaseService = {
        ...database,
        query: (operation, evaluate) => Effect.tap(database.query(operation, evaluate), () => afterStep),
        raw: <A extends object = Record<string, unknown>>(
          operation: string,
          text: string,
          values?: readonly unknown[],
        ) => Effect.tap(database.raw<A>(operation, text, values), () => afterStep),
        transaction: (evaluate) => Effect.tap(database.transaction(evaluate), () => afterStep),
      }
      return yield* options.program(counting).pipe(Effect.provideService(Database, counting))
    })
    await runApp(run).catch((error: unknown) => {
      // an interrupted run rejects; one that failed before it was interrupted is a broken test
      if (!reached) throw error
    })
    // The program finished before step N: every step has been interrupted once
    if (!reached) return step - 1
    await options.released(step)
  }
}