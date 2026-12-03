---
extends: worktree-cleanup
when: Cleaning up gekichumai/dxrating worktrees.
---

# Worktree cleanup in dxrating

- **Before** "Prune the confirmed set." In a worktree where the project `verify` skill ran, run `.claude/skills/verify/scripts/verify.sh down` there first (with the run's `VERIFY_RUN_ID` if it set one). `down` stops what `up` started and prints where the evidence stays. Removing the directory alone leaves the servers running. Delete the evidence only after the PR it proves has merged.
