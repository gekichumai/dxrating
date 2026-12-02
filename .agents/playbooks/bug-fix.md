---
extends: bug-fix
when: Fixing a bug in gekichumai/dxrating, including a Sentry issue.
---

# Bug fix in dxrating

- **Before** "Reproduce it yourself on the matching surface via the driver skill" For a production report, read the Sentry issue first: its events, breadcrumbs and the release it started in. Production is read-only for agents, so reproduce it locally with the project `verify` skill. Never reproduce with real accounts on dxrating.net.
- **In** "Verify on the same surface." When the fix touches code a formal model covers, also run that model's skill: `verify-cloud-sync`, `verify-import-ordering` or `verify-session-ownership` in `.claude/skills/`.
- **After** "Stage the commits so the failing repro lands before the fix in git history." When the same mistake could happen elsewhere, add a guard in the order gekichumai/meta#79 uses: one owner module, then a type, then a lint whose message names the fix, then a test. Pair it with a replay in `scripts/guard-replays/` that brings the bug back (see its README). `pnpm guard:replays --only <id>` must pass.
