---
extends: multi-phase-plan
when: Planning a multi-PR change in gekichumai/dxrating.
---

# Multi-phase plan in dxrating

- **In** "Write the plan file." Write the plan in the body of the workstream's gekichumai/meta issue, not in a file in this repo. Create the issue if there is none. The body holds the whole plan: what changes, the landing order, the dependency graph, and one section per PR with the boxes steps 3 and 4 ask for, including the unit, live and perf verification boxes. Its checklist items link each PR once it opens, as AGENTS.md › Collaboration Rules asks. The "plan path" you hand back in step 5 is the issue URL.
