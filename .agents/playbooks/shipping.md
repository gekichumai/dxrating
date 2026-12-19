---
extends: shipping
when: Landing, deploying or watching a merged PR or stack in gekichumai/dxrating.
---

# Shipping in dxrating

The landing rules are AGENTS.md › Merging. These changes add this repo's mechanics to pstack's Shipping playbook.

- **Before** "Resolve the forge, then verify each PR independently before it lands." Check the PR against AGENTS.md › Merging, which says what lands on the owner's standing authority and what stops at merge-ready.
- **After** "Stop at the ceiling." Watch each landed PR through its deploy (AGENTS.md › Deployment). For a change users can see, check the merged commit on a production build (`pnpm --filter @gekichumai/dxrating-web build`, then `preview`) with the project `verify` skill, in at least one non-English locale, with no hydration errors in the console. Then confirm that the `Release` run for its tag succeeded. For a change to the HTML cache, run `verify.sh cache-check <path>` on dxrating.net once the release is live (AGENTS.md › Production). If something breaks, roll back or hotfix, and record it on the workstream's meta issue.
