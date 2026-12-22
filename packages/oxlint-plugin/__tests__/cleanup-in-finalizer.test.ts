import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import plugin from '../index.ts'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })
const skipped = { message: /^Interruption skips this branch/ }

tester.run('cleanup-in-finalizer', plugin.rules['cleanup-in-finalizer'], {
  valid: [
    // re-raising the interruption is not cleanup
    `Effect.gen(function* () {
      const exit = yield* Effect.exit(work)
      if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.failCause(exit.cause)
      yield* report(exit)
    })`,
    // a release callback gets the exit and runs on interruption
    `Effect.acquireRelease(start, (job, exit) => (Exit.hasInterrupts(exit) ? fail(job) : Effect.void))`,
    // work that runs only when the exit was not an interruption is not cleanup for one
    `Effect.gen(function* () {
      const exit = yield* Effect.exit(work)
      if (!Cause.hasInterruptsOnly(exit.cause)) {
        yield* Effect.sync(() => reportFailure(Cause.squash(exit.cause)))
      }
    })`,
    // re-raising with Effect.interrupt
    `Effect.gen(function* () {
      const exit = yield* Effect.exit(work)
      if (Exit.hasInterrupts(exit)) return yield* Effect.interrupt
    })`,
    // a Promise continuation is not a fiber
    `run().then((exit) => {
      if (Cause.hasInterruptsOnly(exit.cause)) throw new ClientClosedRequestError()
    })`,
  ],
  invalid: [
    {
      code: `Effect.gen(function* () {
        const exit = yield* Effect.exit(work)
        if (Exit.isSuccess(exit)) {
          return exit.value
        } else if (Cause.hasInterruptsOnly(exit.cause)) {
          yield* Effect.uninterruptible(fail('interrupted'))
          return yield* Effect.failCause(exit.cause)
        }
      })`,
      errors: [skipped],
    },
    {
      code: `function* settle(exit) {
        if (Exit.hasInterrupts(exit)) yield* releaseClaim
      }`,
      errors: [skipped],
    },
    // the else of a negated check is the branch that runs on an interruption
    {
      code: `function* settle(exit) {
        if (!Exit.hasInterrupts(exit)) return exit.value
        else yield* releaseClaim
      }`,
      errors: [skipped],
    },
  ],
})