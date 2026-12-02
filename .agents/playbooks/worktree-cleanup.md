---
extends: worktree-cleanup
when: Cleaning up gekichumai/dxrating worktrees.
---

# Worktree cleanup in dxrating

- **Before** "Prune the confirmed set." In a worktree where the project `verify` skill ran, run `.claude/skills/verify/scripts/verify.sh down` there first, with `VERIFY_RUN_ID` set to that run's id. The id defaults to the worktree's directory name, so two worktrees with the same name under different parents share one id: pass the id explicitly then. `down` stops the dev servers and, for an `up --backend` run, the `dxrv-pg-*` Postgres container. Removing the directory alone leaves them running. The proof stays in `<VERIFY_ROOT>/<run id>/evidence/`, where `VERIFY_ROOT` defaults to `${XDG_CACHE_HOME:-~/.cache}/dxrating-verify`. Delete it only after the PR it proves has merged.
