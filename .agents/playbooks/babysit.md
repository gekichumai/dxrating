---
extends: babysit
when: Watching or driving a gekichumai/dxrating PR to merge-ready.
---

# Babysit in dxrating

- **In** "Order: conflicts, threads, CI." Before treating a failing check as this PR's failure, read the same workflow's latest run on main (`gh run list --branch main --workflow <file>`). A check that fails the same way on main is a problem with the base: report it in one line and push nothing for it. No check on main is required (gekichumai/meta#79), but the PR's own failures still get fixed.
