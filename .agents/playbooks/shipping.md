---
extends: shipping
when: Landing, deploying or watching a merged PR or stack in gekichumai/dxrating.
---

# Shipping in dxrating

The rules live in AGENTS.md › Collaboration Rules › Merging (from gekichumai/meta#16). These changes place them in pstack's Shipping playbook.

- **Before** "Resolve the forge, then verify each PR independently before it lands." Check the PR against AGENTS.md › Merging. Fixes, small changes, SEO, and docs and convention updates carry the owner's standing landing authority. A reserved workstream stops at merge-ready: no merge, deploy, TestFlight upload, production data change or feature flag flip until the owner says go.
- **After** "Stop at the ceiling." Watch each landed PR through its deploy (AGENTS.md › Deployment). For a change users can see, check the merged commit on a production build (`pnpm --filter @gekichumai/dxrating-web build`, then `preview`) with the project `verify` skill, in at least one non-English locale, with no hydration errors in the console. Then confirm that the `Release` run for its tag succeeded. The verify skill never drives dxrating.net, because production stays read-only for agents. If something breaks, roll back or hotfix, and record it on the workstream's meta issue.
