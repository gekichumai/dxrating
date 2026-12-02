---
extends: worktree-cleanup
when: Cleaning up gekichumai/dxrating worktrees.
---

# Worktree cleanup in dxrating

- **Before** "Prune the confirmed set." In a worktree where the project `verify` skill ran, run `.claude/skills/verify/scripts/verify.sh down` there first, with `VERIFY_RUN_ID` set to that run's id (it defaults to the worktree's directory name). It stops the dev servers and the `dxrv-pg-*` Postgres container that run started. Removing the directory alone leaves them running. The proof stays in `~/.cache/dxrating-verify/<run id>/evidence/`. Delete it only after the PR it proves has merged.
