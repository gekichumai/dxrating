---
extends: bug-fix
when: Fixing a bug in gekichumai/dxrating, including a Sentry issue.
---

# Bug fix in dxrating

- **Before** "Reproduce it yourself on the matching surface via the control skill" For a production report, read the Sentry issue first: its events, breadcrumbs and the release it started in. Reproduce it locally with the project `verify` skill (AGENTS.md › Production). For a bug that only shows in a production build, such as a hydration error (React #418), reproduce it on `pnpm --filter @gekichumai/dxrating-web build` plus `preview`, because `verify.sh up` runs the dev server.
- **In** "Verify on the same surface." When the fix touches code a formal model covers, also run that model's skill: `verify-cloud-sync`, `verify-import-ordering` or `verify-session-ownership` in `.claude/skills/`.
- **After** "Stage the commits so the failing repro lands before the fix in git history." When the same mistake could happen elsewhere, add a guard in the order gekichumai/meta#79 uses: one owner module, then a type, then a lint whose message names the fix, then a test. Pair it with a replay in `scripts/guard-replays/` that brings the bug back (see its README). `pnpm guard:replays --only <id>` must pass. A guard wider than the fix lands as its own PR after the fix, so the fix itself stays the smallest change the evidence justifies.
