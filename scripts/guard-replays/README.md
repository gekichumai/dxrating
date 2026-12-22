# Guard replays

Each guard in this repo (a lint rule, a type, a test, a formal model) exists because someone made a mistake that reached a PR or production. A replay reintroduces that mistake and runs the guard. The guard must fail.

`pnpm guard:replays --only <id>` runs one replay. The CI gate runs the replays that need nothing, the backend integration job runs those that need `postgres`, the formal models job runs those that need `tlc`, and the web e2e replay job runs those that need `e2e`. On a pull request it runs only the replays whose patched files, spec or own files changed (`scripts/e2e-plan.mts`); main and the nightly run do all of them. A guard that stops catching its mistake fails the build. A 3-way apply needs the recorded blobs, so these jobs check out the full history (`fetch-depth: 0`, `filter: blob:none`). `scripts/guard-replays/run.test.ts` (in `pnpm test:infra`) tests the runner itself.

## Add a replay

1. Reintroduce the past mistake in today's code, in the smallest form that still shows it. When the guard covers a whole directory (most lint rules), put the mistake in a new file there rather than in a file people maintain: no later edit can break that replay.
2. Record the change: `git diff --full-index --no-ext-diff > scripts/guard-replays/replays/<id>/replay.patch`, then restore the files, and commit the patch together with the code it was recorded against. `--full-index` records the blob each file had, which lets the runner merge the patch into code that changes later; the runner refuses a patch without it. `git diff` leaves out a new file until you run `git add --intent-to-add <file>`; afterwards, `git rm --cached <file>` and delete it.
3. Write `replays/<id>/replay.json`:

   | Field | Meaning |
   | --- | --- |
   | `mistake` | The mistake in one sentence. |
   | `history` | The PRs or commits where it happened. |
   | `guard` | The guard that catches it. |
   | `check` | The command that must fail. It runs with `sh -c` from the repo root. |
   | `expect` | Text that the failing output must contain, so an unrelated failure does not count. Leave out a `file:line` the message starts with: the line moves when anyone edits the file, and the runner refuses it. |
   | `needs` | Optional. Services the check needs, such as `postgres` or `tlc`. `pnpm guard:replays` runs only replays with no needs; `pnpm guard:replays --needs postgres` runs only those that need `postgres`, in the job that has it. |
   | `setup` | Optional. A command to run once before the check, such as the production build. It must pass. |
   | `batch` | Optional, with `setup`. Replays that name the same batch are applied together and share one run of the setup. Their patches must change different files, and neither `expect` may contain the other, or one mistake could pass for the other; the runner refuses such a batch. Put a replay whose `expect` is taken in another batch. |

   A Playwright `check` ends with `--retries=0 --trace=off`. Its tests are meant to fail, and on CI a failed test that keeps its trace hangs until the 60-second test timeout (gekichumai/dxrating#815).

4. Run `pnpm guard:replays --only <id>`.

## When a replay fails

- **No longer applies.** An edit next to the replayed lines does not cause this: the runner then merges the patch with `git apply --3way` against the blobs it was recorded against, and when that conflicts or git lacks the blobs, applies the changed lines without their context (`git apply -C0`). It fails only when the replayed lines themselves changed or moved to another file. A replay applied without context may land in the wrong place; its guard then does not fire, and the message says to record it again. Reintroduce the same mistake in today's code and record the patch again as in step 2. Don't move or reshape your own change to keep an old patch applying.
- **The guard let the mistake through.** The guard was weakened or removed. Restore it, or explain in the PR why the mistake is now impossible some other way and delete the replay.
