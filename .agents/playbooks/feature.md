---
extends: feature
when: Building a feature in gekichumai/dxrating.
---

# Feature in dxrating

- **In** "Verify on the matching surface." Drive the change with the project `verify` skill. For a change visible in the server render, also follow AGENTS.md › Web SSR and Hydration: load a non-English locale on a production build and check the console for hydration errors. `apps/web/e2e/hydration-matrix.spec.ts` covers routes × locales. New UI text goes into every locale (AGENTS.md › Adding UI Text). When the change touches code a formal model covers, run that model's `verify-*` skill in `.claude/skills/`.
