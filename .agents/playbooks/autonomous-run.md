---
extends: autonomous-run
when: Running unattended in gekichumai/dxrating until a stated goal is met.
---

# Autonomous run in dxrating

- **In** "State the exit condition as a checkable predicate before the first iteration" When the work belongs to a workstream the owner reserved for review (AGENTS.md › Collaboration Rules › Merging), the predicate ends at merge-ready PRs. It never includes a merge, a deploy, a TestFlight upload, a production data change or a feature flag flip, because those wait for the owner's go.
